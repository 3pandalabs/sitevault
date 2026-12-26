// Daily backup (src/backup.ts): in-memory KV/R2/D1 with real pagination, so
// the resumable state machine is exercised across several ticks.
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { backupTick, isLastTick, ymd, type BackupEnv } from "../src/backup.js";

type Obj = { bytes: Uint8Array; uploaded: Date; httpMetadata?: unknown; customMetadata?: unknown };

const toBytes = async (v: unknown): Promise<Uint8Array> => {
  if (typeof v === "string") return new TextEncoder().encode(v);
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return new Uint8Array(await new Response(v as ReadableStream).arrayBuffer());
};

function memR2(clock: () => Date) {
  const data = new Map<string, Obj>();
  const obj = (key: string, o: Obj) => ({
    key,
    size: o.bytes.byteLength,
    etag: `e-${key}`,
    uploaded: o.uploaded,
    httpMetadata: o.httpMetadata,
    customMetadata: o.customMetadata,
    body: new Blob([o.bytes as BlobPart]).stream(),
    arrayBuffer: async () => o.bytes.slice().buffer,
    json: async () => JSON.parse(new TextDecoder().decode(o.bytes)),
  });
  const bucket = {
    data,
    async put(key: string, value: unknown, opts?: { httpMetadata?: unknown; customMetadata?: unknown }) {
      data.set(key, { bytes: await toBytes(value), uploaded: clock(), httpMetadata: opts?.httpMetadata, customMetadata: opts?.customMetadata });
    },
    async get(key: string) {
      const o = data.get(key);
      return o ? obj(key, o) : null;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
    async list({ prefix = "", cursor, limit = 1000 }: { prefix?: string; cursor?: string; limit?: number } = {}) {
      const all = [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = all.slice(start, start + limit);
      const truncated = start + limit < all.length;
      return { objects: page.map((k) => obj(k, data.get(k)!)), truncated, cursor: truncated ? String(start + limit) : undefined };
    },
    async createMultipartUpload(key: string, opts?: { httpMetadata?: unknown }) {
      return {
        async uploadPart(n: number, v: Uint8Array) {
          return { partNumber: n, etag: "p", bytes: v };
        },
        async complete(parts: Array<{ bytes: Uint8Array }>) {
          const len = parts.reduce((a, p) => a + p.bytes.byteLength, 0);
          const out = new Uint8Array(len);
          let o = 0;
          for (const p of parts) {
            out.set(p.bytes, o);
            o += p.bytes.byteLength;
          }
          data.set(key, { bytes: out, uploaded: clock(), httpMetadata: opts?.httpMetadata });
        },
        async abort() {},
      };
    },
  };
  return bucket;
}

function memKv(n: number) {
  const data = new Map<string, { value: string; metadata?: unknown }>();
  for (let i = 0; i < n; i++) data.set(`site:s${String(i).padStart(4, "0")}`, { value: JSON.stringify({ i }), metadata: { status: "live" } });
  return {
    data,
    async put(key: string, value: string) {
      data.set(key, { value });
    },
    async delete(key: string) {
      data.delete(key);
    },
    async list({ cursor, limit = 1000, prefix = "" }: { cursor?: string; limit?: number; prefix?: string }) {
      const all = [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const keys = all.slice(start, start + limit).map((name) => ({ name, metadata: data.get(name)!.metadata }));
      const done = start + limit >= all.length;
      return { keys, list_complete: done, cursor: done ? undefined : String(start + limit) };
    },
    async get(keys: string[] | string) {
      if (typeof keys === "string") return data.get(keys)?.value ?? null;
      return new Map(keys.map((k) => [k, data.get(k)?.value ?? null]));
    },
  };
}

function memD1(rows: number) {
  const daily = Array.from({ length: rows }, (_, i) => ({ __rowid: i + 1, slug: `s${i}`, day: "2026-11-28", views: i }));
  return {
    prepare(sql: string) {
      let arg = 0;
      const stmt = {
        bind(a: number) {
          arg = a;
          return stmt;
        },
        async all() {
          if (sql.includes("sqlite_master")) return { results: [{ type: "table", name: "daily", tbl_name: "daily", sql: "CREATE TABLE daily (...)" }] };
          const m = /LIMIT (\d+)/.exec(sql);
          return { results: daily.filter((r) => r.__rowid > arg).slice(0, Number(m![1])) };
        },
      };
      return stmt;
    },
  };
}

function lines(r: ReturnType<typeof memR2>, key: string) {
  const o = r.data.get(key);
  if (!o) throw new Error(`missing ${key}`);
  return gunzipSync(o.bytes).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function setup(kvKeys: number, d1Rows: number) {
  let now = new Date("2026-11-29T03:00:00Z");
  const clock = () => now;
  const photos = memR2(clock);
  const backups = memR2(clock);
  const env = { SITES: memKv(kvKeys), PHOTOS: photos, STATS: memD1(d1Rows), BACKUPS: backups } as unknown as BackupEnv;
  return { env, photos, backups, setNow: (d: Date) => (now = d), clock };
}

async function runDay(env: BackupEnv, start: Date, maxTicks = 24) {
  let s = null;
  for (let t = 0; t < maxTicks; t++) {
    s = await backupTick(env, new Date(start.getTime() + t * 5 * 60_000));
    if (s?.phase === "done") return s;
  }
  return s;
}

describe("daily backup", () => {
  it("exports KV, D1 and the photo inventory, copies site files, across several ticks", async () => {
    const { env, photos, backups, setNow } = setup(1200, 1100);
    setNow(new Date("2026-11-28T10:00:00Z"));
    for (let i = 0; i < 450; i++) await photos.put(`sites/s${i}/p${i}.jpg`, `photo-${i}`, { httpMetadata: { contentType: "image/jpeg" } });
    await photos.put("leads/s1/x.jpg", "lead");
    await photos.put("drafts/d1/draft.json", "{}");
    const start = new Date("2026-11-29T03:00:00Z");
    setNow(start);
    const s = await runDay(env, start);
    expect(s?.phase).toBe("done");
    expect(s!.ticks).toBeGreaterThan(1); // the budget split the work
    const date = ymd(start);
    const kv = lines(backups, `kv/SITES/${date}.jsonl.gz`);
    expect(kv).toHaveLength(1200);
    expect(kv[0]).toEqual({ key: "site:s0000", value: '{"i":0}', metadata: { status: "live" }, expiration: null });
    const d1 = lines(backups, `d1/sitevault-stats/${date}.jsonl.gz`);
    expect(d1[0].type).toBe("schema");
    expect(d1.filter((l) => l.type === "row")).toHaveLength(1100);
    const inv = lines(backups, `r2-inventory/${date}.jsonl.gz`);
    expect(inv).toHaveLength(452);
    expect(inv[0]).toHaveProperty("etag");
    const copies = [...backups.data.keys()].filter((k) => k.startsWith("photos/"));
    expect(copies).toHaveLength(450); // sites/ only: never leads/ or drafts/
    expect(new TextDecoder().decode(backups.data.get("photos/sites/s3/p3.jpg")!.bytes)).toBe("photo-3");
    expect([...backups.data.keys()].some((k) => k.startsWith("_tmp/"))).toBe(false);
    expect(backups.data.has("_state/last-success.json")).toBe(true);
    // Later ticks the same day do nothing.
    const again = await backupTick(env, new Date("2026-11-29T03:30:00Z"));
    expect(again?.ticks).toBe(s!.ticks);
  });

  it("copies only new photos the next day, prunes dated files past 30 days, never photo copies", async () => {
    const { env, photos, backups, setNow } = setup(3, 2);
    setNow(new Date("2026-11-27T10:00:00Z"));
    await photos.put("sites/a/old.jpg", "old");
    const day1 = new Date("2026-11-28T03:00:00Z");
    setNow(day1);
    await runDay(env, day1);
    await backups.put("kv/SITES/2026-10-01.jsonl.gz", "x");
    await backups.put("r2-inventory/2026-10-29.jsonl.gz", "x"); // exactly 31 days before
    await backups.put("d1/sitevault-stats/2026-10-31.jsonl.gz", "x"); // 29 days: kept
    await backups.put("photos/sites/gone/old.jpg", "kept forever");
    backups.data.get("photos/sites/a/old.jpg")!.bytes = new TextEncoder().encode("marker");
    setNow(new Date("2026-11-28T20:00:00Z"));
    await photos.put("sites/a/new.jpg", "new");
    const day2 = new Date("2026-11-29T03:00:00Z");
    setNow(day2);
    const s = await runDay(env, day2);
    expect(s?.r2.copied).toBe(1);
    expect(new TextDecoder().decode(backups.data.get("photos/sites/a/old.jpg")!.bytes)).toBe("marker"); // not re-copied
    expect(backups.data.has("photos/sites/a/new.jpg")).toBe(true);
    expect(backups.data.has("kv/SITES/2026-10-01.jsonl.gz")).toBe(false);
    expect(backups.data.has("r2-inventory/2026-10-29.jsonl.gz")).toBe(false);
    expect(backups.data.has("d1/sitevault-stats/2026-10-31.jsonl.gz")).toBe(true);
    expect(backups.data.has("kv/SITES/2026-11-28.jsonl.gz")).toBe(true);
    expect(backups.data.has("photos/sites/gone/old.jpg")).toBe(true);
  });

  it("purges the photo copies of deleted (tombstoned) sites only, never live sites' or re-used addresses'", async () => {
    const { env, backups, setNow } = setup(3, 2);
    const kv = (env as unknown as { SITES: ReturnType<typeof memKv> }).SITES;
    setNow(new Date("2026-11-28T10:00:00Z"));
    for (const k of ["photos/sites/gone/a.jpg", "photos/sites/gone/b.jpg", "photos/sites/reused/a.jpg", "photos/sites/s0001/a.jpg", "photos/sites/other/a.jpg"]) await backups.put(k, "x");
    await kv.put("deleted:gone", "2026-11-27T00:00:00Z");
    await kv.put("deleted:reused", "2026-11-27T00:00:00Z");
    await kv.put("site:reused", "{}"); // the address was taken again by a new site
    const start = new Date("2026-11-29T03:00:00Z");
    const s = await runDay(env, start);
    expect(s?.phase).toBe("done");
    expect(s!.photosPurged).toBe(2);
    expect(backups.data.has("photos/sites/gone/a.jpg")).toBe(false);
    expect(backups.data.has("photos/sites/gone/b.jpg")).toBe(false);
    expect(backups.data.has("photos/sites/reused/a.jpg")).toBe(true);
    expect(backups.data.has("photos/sites/s0001/a.jpg")).toBe(true); // live site untouched
    expect(backups.data.has("photos/sites/other/a.jpg")).toBe(true); // no tombstone, untouched
    expect(kv.data.has("deleted:gone")).toBe(false);
    expect(kv.data.has("deleted:reused")).toBe(false);
  });

  it("pages ops after three failed ticks in a row", async () => {
    const { env } = setup(3, 0);
    const posts: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      posts.push(`${url} ${String((init?.headers as Record<string, string>)?.Title)}`);
      return new Response("ok");
    }) as typeof fetch;
    try {
      (env as { OPS_NTFY_TOPIC?: string }).OPS_NTFY_TOPIC = "topic";
      (env.SITES as unknown as { list: () => Promise<never> }).list = async () => {
        throw new Error("kv down");
      };
      const t = new Date("2026-11-29T03:00:00Z");
      for (let i = 0; i < 3; i++) await backupTick(env, new Date(t.getTime() + i * 300_000));
      expect(posts).toEqual(["https://ntfy.sh/topic SiteVault backup failed"]);
      expect(isLastTick(new Date("2026-11-29T04:55:00Z"))).toBe(true);
      expect(isLastTick(new Date("2026-11-29T04:50:00Z"))).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
