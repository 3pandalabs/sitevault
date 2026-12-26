// Daily backup of SiteVault's data into R2 `sitevault-backups` (2026-11-29).
//
// What lands in the backup bucket (all gzipped JSONL, one JSON object a line):
//   kv/<binding>/<YYYY-MM-DD>.jsonl.gz       every KV key: { key, value, metadata, expiration }
//   d1/<database>/<YYYY-MM-DD>.jsonl.gz      { type: "schema", name, sql } then { type: "row", table, row }
//   r2-inventory/<YYYY-MM-DD>.jsonl.gz       every object in sitevault-photos: { key, size, etag, uploaded }
//   photos/<key>                             a second copy of each customer-site file (`sites/` only),
//                                            copied once when it is new; deleted ONLY for sites the owner/admin deleted
//                                            (see "deleted:" tombstones below), never anything else
// Dated files older than RETENTION_DAYS are deleted at the end of each run.
//
// The account is on the Workers FREE plan: a cron invocation gets ~10 ms of CPU
// and 1,000 binding operations. So one run is a resumable state machine (state
// in R2 `_state/run.json`, strongly consistent) driven by a cron that fires
// every 5 minutes for two hours (03:00-04:55 UTC). Each tick does a bounded
// chunk of work and writes its output as a gzip member under `_tmp/<date>/`;
// the last step joins the members (concatenated gzip members are one valid
// gzip stream) into the dated file. Today's data finishes in the first tick;
// the window leaves room for ~24x that per tick.
//
// Failures: a throwing tick is retried on the next tick; after MAX_ERRORS in a
// row, or if the run has not finished by the last tick, ops are paged through
// the org's public ntfy.sh alert topic (the watchdog's pattern) and the summary
// is logged. Not configured (no OPS_NTFY_TOPIC) = console.error only.

export interface BackupEnv {
  SITES: KVNamespace;
  PHOTOS: R2Bucket;
  STATS?: D1Database;
  BACKUPS?: R2Bucket;
  OPS_NTFY_TOPIC?: string;
}

export const BACKUP_CRON = "*/5 3-4 * * *";
export const RETENTION_DAYS = 30;
const STATE_KEY = "_state/run.json";
const LAST_SUCCESS_KEY = "_state/last-success.json";
const MAX_ERRORS = 3;
/** Re-copy photos uploaded up to this long before the last successful run started (clock skew, late uploads). */
const COPY_OVERLAP_MS = 6 * 3600_000;
/** Per-tick budgets, sized for the free plan (10 ms CPU, 1,000 binding ops). */
const KV_PAGE = 250;
const KV_BULK = 100;
const D1_PAGE = 500;
const R2_PAGE = 200;
const OPS_BUDGET = 600;
const RECORD_BUDGET = 1000;
const MULTIPART_MIN = 5 * 1024 * 1024;
/** Dated outputs this job owns; retention only ever looks under these. Never `photos/`. */
const DATED_PREFIXES = ["kv/", "d1/", "r2-inventory/"];
/** Customer-site files worth a second copy. drafts/ live 1 hour, leads/ are deleted after 90 days (privacy page), addr/ are reservations. */
const COPY_PREFIX = "sites/";

/**
 * Deleting a site (index.ts purgeSite) writes `deleted:<slug>` into KV. The
 * retention step then removes `photos/sites/<slug>/` from the backup bucket and
 * the tombstone, unless a site has since re-used the address (then it only
 * drops the tombstone). Only tombstoned slugs are ever touched, so live sites'
 * photo copies cannot be lost.
 */
export const DELETED_PREFIX = "deleted:";
export const DELETED_TTL_SECONDS = 45 * 86400;
const TOMBSTONES_PER_RUN = 20;

const KV_NAMESPACES: Array<keyof Pick<BackupEnv, "SITES">> = ["SITES"];
const D1_NAME = "sitevault-stats";

type Phase = "kv" | "d1" | "r2" | "finalize" | "retention" | "done";

export interface RunState {
  date: string;
  startedAt: string;
  copySince: string | null;
  phase: Phase;
  kv: { ns: number; cursor: string | null; seq: number; keys: number };
  d1: { tables: string[] | null; ti: number; after: number; seq: number; rows: number; schemaDone: boolean };
  r2: { cursor: string | null; offset: number; seq: number; objects: number; bytes: number; copied: number; copiedBytes: number };
  files: Record<string, number>;
  deleted: number;
  photosPurged?: number;
  errors: number;
  lastError: string | null;
  failed: boolean;
  alerted: boolean;
  ticks: number;
  finishedAt: string | null;
  notes: string[];
}

export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function newState(now: Date, copySince: string | null): RunState {
  return {
    date: ymd(now),
    startedAt: now.toISOString(),
    copySince,
    phase: "kv",
    kv: { ns: 0, cursor: null, seq: 0, keys: 0 },
    d1: { tables: null, ti: 0, after: 0, seq: 0, rows: 0, schemaDone: false },
    r2: { cursor: null, offset: 0, seq: 0, objects: 0, bytes: 0, copied: 0, copiedBytes: 0 },
    files: {},
    deleted: 0,
    errors: 0,
    lastError: null,
    failed: false,
    alerted: false,
    ticks: 0,
    finishedAt: null,
    notes: [],
  };
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const pad = (n: number) => String(n).padStart(6, "0");
const tmpPrefix = (date: string, file: string) => `_tmp/${date}/${file}/`;

interface Budget {
  ops: number;
  records: number;
}

/** One gzip member of `file` (a final path) for this tick. Empty text still writes a member so the file exists. */
async function writeChunk(b: R2Bucket, s: RunState, file: string, seq: number, lines: string[], budget: Budget) {
  await b.put(tmpPrefix(s.date, file) + pad(seq), await gzip(lines.length ? lines.join("\n") + "\n" : ""));
  budget.ops -= 1;
}

async function stepKv(env: BackupEnv, b: R2Bucket, s: RunState, budget: Budget) {
  const name = KV_NAMESPACES[s.kv.ns];
  if (!name) {
    s.phase = "d1";
    return;
  }
  const kv = env[name];
  const page = await kv.list({ cursor: s.kv.cursor ?? undefined, limit: KV_PAGE });
  budget.ops -= 1;
  const keys = page.keys;
  const values = new Map<string, string | null>();
  for (let i = 0; i < keys.length; i += KV_BULK) {
    const batch = keys.slice(i, i + KV_BULK).map((k) => k.name);
    const got = await kv.get(batch, "text");
    budget.ops -= 1;
    for (const [k, v] of got) values.set(k, v);
  }
  const lines: string[] = [];
  for (const k of keys) {
    const value = values.get(k.name);
    if (value == null) continue; // expired between list and get
    lines.push(JSON.stringify({ key: k.name, value, metadata: k.metadata ?? null, expiration: k.expiration ?? null }));
  }
  s.kv.keys += lines.length;
  budget.records -= keys.length;
  await writeChunk(b, s, `kv/${name}/${s.date}.jsonl.gz`, s.kv.seq++, lines, budget);
  if (page.list_complete) {
    s.kv.ns += 1;
    s.kv.cursor = null;
    s.kv.seq = 0;
  } else {
    s.kv.cursor = (page as { cursor?: string }).cursor ?? null;
  }
}

async function stepD1(env: BackupEnv, b: R2Bucket, s: RunState, budget: Budget) {
  const db = env.STATS;
  const file = `d1/${D1_NAME}/${s.date}.jsonl.gz`;
  if (!db) {
    s.notes.push("D1 binding STATS missing: D1 not exported (relies on Time Travel)");
    s.phase = "r2";
    return;
  }
  if (!s.d1.schemaDone) {
    const res = await db
      .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type DESC, name")
      .all<{ type: string; name: string; tbl_name: string; sql: string }>();
    budget.ops -= 1;
    const rows = res.results ?? [];
    s.d1.tables = rows.filter((r) => r.type === "table").map((r) => r.name);
    const lines = rows.map((r) => JSON.stringify({ type: "schema", kind: r.type, name: r.name, table: r.tbl_name, sql: r.sql }));
    await writeChunk(b, s, file, s.d1.seq++, lines, budget);
    s.d1.schemaDone = true;
    return;
  }
  const table = s.d1.tables?.[s.d1.ti];
  if (table === undefined) {
    s.phase = "r2";
    return;
  }
  const quoted = `"${table.replace(/"/g, '""')}"`;
  const res = await db.prepare(`SELECT rowid AS "__rowid", * FROM ${quoted} WHERE rowid > ?1 ORDER BY rowid LIMIT ${D1_PAGE}`).bind(s.d1.after).all<Record<string, unknown>>();
  budget.ops -= 1;
  const rows = res.results ?? [];
  const lines: string[] = [];
  for (const r of rows) {
    const { __rowid, ...row } = r;
    s.d1.after = Number(__rowid);
    lines.push(JSON.stringify({ type: "row", table, row }));
  }
  s.d1.rows += rows.length;
  budget.records -= rows.length;
  if (lines.length) await writeChunk(b, s, file, s.d1.seq++, lines, budget);
  if (rows.length < D1_PAGE) {
    s.d1.ti += 1;
    s.d1.after = 0;
  }
}

async function stepR2(env: BackupEnv, b: R2Bucket, s: RunState, budget: Budget) {
  const page = await env.PHOTOS.list({ cursor: s.r2.cursor ?? undefined, limit: R2_PAGE });
  budget.ops -= 1;
  const since = s.copySince ? Date.parse(s.copySince) - COPY_OVERLAP_MS : -Infinity;
  const lines: string[] = [];
  let i = s.r2.offset;
  for (; i < page.objects.length; i++) {
    if (budget.ops < 4) break; // leave room for the chunk + state writes
    const o = page.objects[i]!;
    lines.push(JSON.stringify({ key: o.key, size: o.size, etag: o.etag, uploaded: o.uploaded.toISOString() }));
    s.r2.objects += 1;
    s.r2.bytes += o.size;
    if (o.key.startsWith(COPY_PREFIX) && o.uploaded.getTime() >= since) {
      const src = await env.PHOTOS.get(o.key);
      budget.ops -= 1;
      if (src) {
        await b.put(`photos/${o.key}`, src.body, { httpMetadata: src.httpMetadata, customMetadata: src.customMetadata });
        budget.ops -= 1;
        s.r2.copied += 1;
        s.r2.copiedBytes += o.size;
      }
    }
  }
  budget.records -= i - s.r2.offset;
  await writeChunk(b, s, `r2-inventory/${s.date}.jsonl.gz`, s.r2.seq++, lines, budget);
  if (i < page.objects.length) {
    s.r2.offset = i; // same page again next step (R2 cursors are stable)
    return;
  }
  s.r2.offset = 0;
  if (page.truncated) s.r2.cursor = page.cursor;
  else s.phase = "finalize";
}

/** Joins each file's gzip members (in order) into its final path, then removes `_tmp/<date>/`. */
async function stepFinalize(b: R2Bucket, s: RunState, budget: Budget) {
  const prefix = `_tmp/${s.date}/`;
  const chunks: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await b.list({ prefix, cursor });
    budget.ops -= 1;
    for (const o of page.objects) chunks.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const byFile = new Map<string, string[]>();
  for (const k of chunks.sort()) {
    const file = k.slice(prefix.length, k.lastIndexOf("/"));
    byFile.set(file, [...(byFile.get(file) ?? []), k]);
  }
  for (const [file, keys] of byFile) {
    // application/gzip, NOT Content-Encoding: gzip, or downloaders (wrangler, browsers) silently gunzip it.
    const meta = { httpMetadata: { contentType: "application/gzip" } };
    let size = 0;
    if (keys.length === 1) {
      const one = await b.get(keys[0]!);
      budget.ops -= 1;
      if (!one) throw new Error(`missing chunk ${keys[0]}`);
      size = one.size;
      await b.put(file, one.body, meta);
      budget.ops -= 1;
    } else {
      const up = await b.createMultipartUpload(file, meta);
      const parts: R2UploadedPart[] = [];
      let buf: Uint8Array[] = [];
      let bufLen = 0;
      const flush = async () => {
        const joined = new Uint8Array(bufLen);
        let o = 0;
        for (const x of buf) {
          joined.set(x, o);
          o += x.byteLength;
        }
        parts.push(await up.uploadPart(parts.length + 1, joined));
        budget.ops -= 1;
        buf = [];
        bufLen = 0;
      };
      try {
        for (const k of keys) {
          const c = await b.get(k);
          budget.ops -= 1;
          if (!c) throw new Error(`missing chunk ${k}`);
          const bytes = new Uint8Array(await c.arrayBuffer());
          buf.push(bytes);
          bufLen += bytes.byteLength;
          size += bytes.byteLength;
          if (bufLen >= MULTIPART_MIN) await flush();
        }
        if (bufLen || !parts.length) await flush();
        await up.complete(parts);
      } catch (err) {
        await up.abort().catch(() => {});
        throw err;
      }
    }
    s.files[file] = size;
  }
  for (let i = 0; i < chunks.length; i += 1000) {
    await b.delete(chunks.slice(i, i + 1000));
    budget.ops -= 1;
  }
  s.phase = "retention";
}

/** Deletes dated exports older than RETENTION_DAYS. Only under DATED_PREFIXES, never photos/. */
async function stepRetention(env: BackupEnv, b: R2Bucket, s: RunState, budget: Budget, now: Date) {
  const cutoff = ymd(new Date(now.getTime() - RETENTION_DAYS * 86400_000));
  const old: string[] = [];
  for (const prefix of DATED_PREFIXES) {
    let cursor: string | undefined;
    do {
      const page = await b.list({ prefix, cursor });
      budget.ops -= 1;
      for (const o of page.objects) {
        const m = /\/(\d{4}-\d{2}-\d{2})\.jsonl\.gz$/.exec(o.key);
        if (m && m[1]! <= cutoff) old.push(o.key);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  for (let i = 0; i < old.length; i += 1000) {
    await b.delete(old.slice(i, i + 1000));
    budget.ops -= 1;
  }
  s.deleted = old.length;
  await purgeDeletedSitePhotos(env, b, s, budget);
  s.phase = "done";
}

async function purgeDeletedSitePhotos(env: BackupEnv, b: R2Bucket, s: RunState, budget: Budget) {
  const tombs = await env.SITES.list({ prefix: DELETED_PREFIX, limit: TOMBSTONES_PER_RUN });
  budget.ops -= 1;
  for (const t of tombs.keys) {
    if (budget.ops < 20) break; // finish the rest tomorrow (tombstones live 45 days)
    const slug = t.name.slice(DELETED_PREFIX.length);
    if (!/^[a-z0-9-]{1,63}$/.test(slug)) {
      await env.SITES.delete(t.name);
      continue;
    }
    if ((await env.SITES.get(`site:${slug}`)) === null && (await env.SITES.get(`alias:${slug}`)) === null) {
      const prefix = `photos/${COPY_PREFIX}${slug}/`;
      let cursor: string | undefined;
      do {
        const page = await b.list({ prefix, cursor });
        budget.ops -= 1;
        const keys = page.objects.map((o) => o.key);
        for (let i = 0; i < keys.length; i += 1000) {
          await b.delete(keys.slice(i, i + 1000));
          budget.ops -= 1;
        }
        s.photosPurged = (s.photosPurged ?? 0) + keys.length;
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    }
    budget.ops -= 1;
    await env.SITES.delete(t.name);
  }
}

async function page(env: BackupEnv, title: string, message: string) {
  console.error("backup alert", { title, message });
  if (!env.OPS_NTFY_TOPIC) return;
  try {
    await fetch(`https://ntfy.sh/${env.OPS_NTFY_TOPIC}`, {
      method: "POST",
      headers: { Title: title, Priority: "4", Tags: "floppy_disk,warning" },
      body: message,
    });
  } catch (err) {
    console.error("backup alert failed", String(err));
  }
}

export function summary(s: RunState) {
  return {
    date: s.date,
    phase: s.phase,
    ticks: s.ticks,
    kvKeys: s.kv.keys,
    d1Rows: s.d1.rows,
    photosObjects: s.r2.objects,
    photosBytes: s.r2.bytes,
    photosCopied: s.r2.copied,
    photosCopiedBytes: s.r2.copiedBytes,
    files: s.files,
    deletedOld: s.deleted,
    photosPurged: s.photosPurged ?? 0,
    notes: s.notes,
    lastError: s.lastError,
  };
}

/**
 * One cron tick. `lastTick` = the final tick of the daily window: an
 * unfinished run is paged then. Returns the run state after the tick.
 */
export async function backupTick(env: BackupEnv, now: Date, lastTick = false): Promise<RunState | null> {
  const b = env.BACKUPS;
  if (!b) {
    console.error("backup skipped: no BACKUPS binding");
    return null;
  }
  const raw = await b.get(STATE_KEY);
  let s: RunState | null = raw ? ((await raw.json()) as RunState) : null;
  if (!s || s.date !== ymd(now)) {
    if (s && s.phase !== "done" && !s.alerted) {
      await page(env, "SiteVault backup incomplete", `The ${s.date} backup stopped at "${s.phase}". ${s.lastError ?? ""}`.trim());
    }
    const last = await b.get(LAST_SUCCESS_KEY);
    const prev = last ? ((await last.json()) as { startedAt?: string }) : null;
    s = newState(now, prev?.startedAt ?? null);
  }
  if (s.phase === "done" || s.failed) return s;

  s.ticks += 1;
  const done = (x: RunState) => x.phase === "done"; // the steps mutate s.phase; keeps TS from narrowing it
  const budget: Budget = { ops: OPS_BUDGET, records: RECORD_BUDGET };
  try {
    while (!done(s) && budget.ops > 20 && budget.records > 0) {
      if (s.phase === "kv") await stepKv(env, b, s, budget);
      else if (s.phase === "d1") await stepD1(env, b, s, budget);
      else if (s.phase === "r2") await stepR2(env, b, s, budget);
      else if (s.phase === "finalize") await stepFinalize(b, s, budget);
      else if (s.phase === "retention") await stepRetention(env, b, s, budget, now);
    }
    s.errors = 0;
  } catch (err) {
    s.errors += 1;
    s.lastError = err instanceof Error ? err.message : String(err);
    console.error("backup tick failed", { date: s.date, phase: s.phase, errors: s.errors, err: s.lastError });
    if (s.errors >= MAX_ERRORS) {
      s.failed = true;
      s.alerted = true;
      await page(env, "SiteVault backup failed", `The ${s.date} backup failed ${s.errors} times in a row at "${s.phase}": ${s.lastError}`);
    }
  }
  if (done(s)) {
    s.finishedAt = now.toISOString();
    await b.put(LAST_SUCCESS_KEY, JSON.stringify({ date: s.date, startedAt: s.startedAt, finishedAt: s.finishedAt, summary: summary(s) }));
    console.log("backup done", JSON.stringify(summary(s)));
  } else if (lastTick && !s.alerted) {
    s.alerted = true;
    await page(env, "SiteVault backup incomplete", `The ${s.date} backup did not finish in the cron window (stopped at "${s.phase}"). ${s.lastError ?? ""}`.trim());
  }
  await b.put(STATE_KEY, JSON.stringify(s));
  return s;
}

/** The cron's last tick of the day (04:55 UTC). */
export function isLastTick(now: Date): boolean {
  return now.getUTCHours() === 4 && now.getUTCMinutes() >= 55;
}
