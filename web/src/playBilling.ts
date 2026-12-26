// India in-app purchases through Google Play: verify route, refund sync, metric.
// Inert unless PLAY_BILLING = "on" (play.ts). The Stripe path is untouched.
//
// A purchase is a one-time product that buys one year of Basic or Pro. It uses
// the same billing record as Stripe: paidUntil + 14 days' grace, then a paused
// page, never deleted. Nothing here is auto-renewing, so renewing stays false.
//
// KV (the SITES namespace):
//   play:tok:<sha256(token)>  -> TokenRecord, metadata {state, settled}. The only
//                                place a purchase token lives, so a token can
//                                never be applied twice or to two sites, and a
//                                refund finds its site.
//   play:sync                 -> {lastMs, at, error?} refund-sync watermark.
import { billingConfig, billingOf, GRACE_DAYS, type Billing, type Plan } from "./billing.js";
import { createPlayClient, playConfigured, playEnabled, PlayError, type PlayClient, type PlayEnv } from "./play.js";
import { sha256Hex } from "./util.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Play Console product ids (one-time, 1 year). Region India only. */
export const PLAY_PRODUCTS: Record<string, { plan: Plan; days: number }> = {
  sv_in_basic_1y: { plan: "basic", days: 365 },
  sv_in_pro_1y: { plan: "pro", days: 365 },
};
export const PLAY_REGION = "IN";
/** The refund cron's schedule (wrangler.jsonc triggers); index.ts routes on it. */
export const PLAY_SYNC_CRON = "7 * * * *";
/** voidedpurchases only looks back 30 days. */
const VOIDED_LOOKBACK_MS = 29 * DAY_MS;
const SYNC_OVERLAP_MS = 60 * 60 * 1000;
/** Workers free plan allows 50 subrequests a run: bound the work of one tick. */
const MAX_REVOKES_PER_TICK = 20;
const MAX_SETTLES_PER_TICK = 8;

export type TokenState = "claiming" | "applied" | "revoked";
export type TokenRecord = {
  slug: string;
  /** The purchase token itself (KV is private), so the hourly sync can retry settling. */
  token: string;
  productId: string;
  plan: Plan;
  days: number;
  nonce: string;
  state: TokenState;
  /** Billing extended on the site yet (false only if a write failed midway; a replay finishes it). */
  granted: boolean;
  /** Acknowledged + consumed at Google. */
  settled: boolean;
  orderId?: string;
  test?: boolean;
  appliedAt: string;
  /** The site's paidUntil before this grant (null = none), so a refund of a first purchase pauses at once. */
  prevPaidUntil: string | null;
  revokedAt?: string;
};

const tokKey = (hash: string) => `play:tok:${hash}`;
const tokenHash = (token: string) => sha256Hex(`play:${token}`);

type SiteLike = { slug: string; status?: string; billing?: Billing };
export type PlayDeps<S extends SiteLike> = {
  /** Edit key or signed-in owner (index.ts authorize). */
  authorize: (slug: string, key: string) => Promise<S | null>;
  loadSite: (slug: string) => Promise<S | null>;
  saveSite: (site: S) => Promise<void>;
  client?: PlayClient;
  now?: () => Date;
  warn?: (msg: string) => void;
};
type KvEnv = PlayEnv & { SITES: KVNamespace; BILLING?: string; EARLY_ACCESS_UNTIL?: string; FESTIVE_UNTIL?: string };

// ---------------------------------------------------------------------------
// Pure billing decisions (unit-tested)

/** Why this site can't buy a Play pass right now, or null. */
export function playPurchaseProblem(b: Billing, plan: Plan, now: Date): string | null {
  if (b.comp) return "comped";
  if (b.renewing) return "stripe_subscription_active";
  const left = b.paidUntil ? Date.parse(b.paidUntil) > now.getTime() : false;
  if (b.plan === "pro" && left && plan === "basic" && !b.earlyAccess) return "would_downgrade";
  return null;
}

/** One year of the plan, added after any time still paid for (never shortens). */
export function applyPlayGrant(b: Billing, plan: Plan, days: number, now: Date): Billing {
  const start = b.paidUntil && Date.parse(b.paidUntil) > now.getTime() ? Date.parse(b.paidUntil) : now.getTime();
  return {
    ...b,
    status: "active",
    plan,
    buildPaid: true,
    renewing: false,
    paidUntil: new Date(start + days * DAY_MS).toISOString(),
  };
}

/**
 * A refunded or charged-back purchase takes its days back. If that leaves
 * nothing paid (the site had no paid time before it), the page pauses at once
 * rather than waiting out the 14-day grace.
 */
export function revokePlayGrant(b: Billing, rec: Pick<TokenRecord, "days" | "prevPaidUntil">, now: Date): Billing {
  if (!b.paidUntil) return b;
  let until = Date.parse(b.paidUntil) - rec.days * DAY_MS;
  const hadTimeBefore = rec.prevPaidUntil !== null && Date.parse(rec.prevPaidUntil) > now.getTime() - GRACE_DAYS * DAY_MS;
  if (until <= now.getTime() && !hadTimeBefore) until = now.getTime() - (GRACE_DAYS + 1) * DAY_MS;
  return { ...b, paidUntil: new Date(until).toISOString() };
}

// ---------------------------------------------------------------------------
// Settle (acknowledge + consume): Google refunds unacknowledged purchases after 3 days,
// and a one-time product can only be bought again once consumed (that is the renewal).

async function settle(client: PlayClient, rec: TokenRecord, token: string): Promise<void> {
  const p = await client.get(rec.productId, token);
  if (!p) throw new PlayError("play_api_error", "purchase_not_found");
  if (p.acknowledgementState !== 1) await client.acknowledge(rec.productId, token);
  if (p.consumptionState !== 1) await client.consume(rec.productId, token);
}

async function putRec(env: KvEnv, hash: string, rec: TokenRecord, ttl?: number): Promise<void> {
  await env.SITES.put(tokKey(hash), JSON.stringify(rec), {
    metadata: { state: rec.state, settled: rec.settled, slug: rec.slug, test: rec.test ?? false },
    ...(ttl ? { expirationTtl: ttl } : {}),
  });
}

/**
 * Account deletion: remove every purchase-token record held for a site (the
 * token index entries). Matches on the slug in the key metadata, falling back
 * to the record for entries without it. Returns how many were deleted. Google
 * keeps its own records; deleting does not refund anything.
 */
export async function deletePlayTokensForSite(env: { SITES: KVNamespace }, slug: string): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  do {
    const page: KVNamespaceListResult<{ slug?: string }> = await env.SITES.list({ prefix: "play:tok:", ...(cursor ? { cursor } : {}) });
    for (const k of page.keys) {
      let mine = k.metadata?.slug === slug;
      if (!k.metadata?.slug) mine = (await env.SITES.get<TokenRecord>(k.name, "json"))?.slug === slug;
      if (mine) {
        await env.SITES.delete(k.name);
        n++;
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return n;
}

// ---------------------------------------------------------------------------
// POST /api/billing/play/verify   {slug, key?, productId, purchaseToken}

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export async function playVerify<S extends SiteLike>(request: Request, env: KvEnv, deps: PlayDeps<S>): Promise<Response> {
  const now = deps.now ?? (() => new Date());
  const warn = deps.warn ?? ((m: string) => console.warn(m));
  if (!playEnabled(env) || !billingConfig(env).on) return reply({ error: "play_disabled" }, 404);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  let body: { slug?: unknown; key?: unknown; productId?: unknown; purchaseToken?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return reply({ error: "bad_json" }, 400);
  }
  const slug = typeof body.slug === "string" ? body.slug : "";
  const key = typeof body.key === "string" ? body.key : "";
  const productId = typeof body.productId === "string" ? body.productId : "";
  const token = typeof body.purchaseToken === "string" ? body.purchaseToken : "";
  const product = PLAY_PRODUCTS[productId];
  if (!product) return reply({ error: "unknown_product" }, 400);
  if (token.length < 10 || token.length > 2000) return reply({ error: "bad_token" }, 400);
  const site = /^[a-z0-9-]+$/.test(slug) ? await deps.authorize(slug, key) : null;
  if (!site) return reply({ error: "forbidden" }, 403);
  if (!playConfigured(env)) return reply({ error: "play_not_configured" }, 503);
  const client = deps.client ?? createPlayClient(env);

  const problem = playPurchaseProblem(billingOf(site), product.plan, now());
  const hash = await tokenHash(token);

  // Known token: replay (same site) or reuse (another site).
  const known = await env.SITES.get<TokenRecord>(tokKey(hash), "json");
  if (known) {
    if (known.slug !== site.slug) return reply({ error: "purchase_already_used" }, 409);
    if (known.state === "revoked") return reply({ error: "purchase_refunded" }, 400);
    if (known.state === "claiming") return reply({ error: "in_progress" }, 409);
    return reply(await finishKnown(env, deps, client, hash, known, token, now(), warn));
  }
  if (problem) return reply({ error: problem }, 409);

  // Claim the token before asking Google, so two requests racing can't both pass.
  const nonce = crypto.randomUUID();
  const claim: TokenRecord = { slug: site.slug, token, productId, plan: product.plan, days: product.days, nonce, state: "claiming", granted: false, settled: false, appliedAt: now().toISOString(), prevPaidUntil: billingOf(site).paidUntil };
  await putRec(env, hash, claim, 120);
  const mine = await env.SITES.get<TokenRecord>(tokKey(hash), "json");
  if (!mine || mine.nonce !== nonce) return reply({ error: "in_progress" }, 409);
  const release = () => env.SITES.delete(tokKey(hash));

  let p;
  try {
    p = await client.get(productId, token);
  } catch (e) {
    await release();
    warn(`play get failed: ${String(e)}`);
    return reply({ error: "play_unavailable" }, 502);
  }
  const reject = async (error: string, status: number, extra: object = {}) => {
    await release();
    return reply({ error, ...extra }, status);
  };
  if (!p || p.purchaseState === 1) return reject("purchase_not_valid", 400);
  if (p.purchaseState === 2) return reject("pending", 202, { status: "pending" }); // slow UPI / cash: the app asks again later
  if (p.purchaseState !== 0) return reject("purchase_not_valid", 400);
  if (p.regionCode !== PLAY_REGION) return reject("region_not_supported", 400);
  // Consumed but unknown here = used by something we no longer have a record of.
  if (p.consumptionState === 1) return reject("purchase_already_used", 409);

  const rec: TokenRecord = { ...claim, state: "applied", orderId: p.orderId, test: p.purchaseType === 0 || undefined, appliedAt: now().toISOString() };
  await putRec(env, hash, rec); // recorded first: a crash before the site write is finished by the replay
  return reply(await finishKnown(env, deps, client, hash, rec, token, now(), warn));
}

/** Make sure an applied token's grant is on the site and settled at Google; the response body. */
async function finishKnown<S extends SiteLike>(env: KvEnv, deps: PlayDeps<S>, client: PlayClient, hash: string, rec: TokenRecord, token: string, now: Date, warn: (m: string) => void) {
  let current = rec;
  if (!current.granted) {
    const fresh = (await deps.loadSite(current.slug)) as S | null;
    if (fresh) {
      const prev = billingOf(fresh).paidUntil;
      current = { ...current, prevPaidUntil: prev, granted: true };
      await deps.saveSite({ ...fresh, billing: applyPlayGrant(billingOf(fresh), current.plan, current.days, now), updatedAt: now.toISOString() } as S);
      await putRec(env, hash, current);
      console.log("play_purchase_applied", { slug: current.slug, productId: current.productId });
    }
  }
  if (!current.settled) {
    try {
      await settle(client, current, token);
      current = { ...current, settled: true };
      await putRec(env, hash, current);
    } catch (e) {
      warn(`play settle failed for ${current.orderId ?? "?"}: ${String(e)}`); // the app's next verify and the hourly sync retry
    }
  }
  const site = await deps.loadSite(current.slug);
  return { ok: true, status: "applied", plan: current.plan, paidUntil: site?.billing?.paidUntil ?? null, settled: current.settled };
}

// ---------------------------------------------------------------------------
// Hourly: refund / chargeback sync + retry of unsettled purchases

export type SyncResult = { skipped?: string; revoked: number; settled: number; error?: string };

export async function playSync<S extends SiteLike>(env: KvEnv, deps: Omit<PlayDeps<S>, "authorize">): Promise<SyncResult> {
  const now = (deps.now ?? (() => new Date()))();
  const warn = deps.warn ?? ((m: string) => console.warn(m));
  if (!playConfigured(env)) return { skipped: "not_configured", revoked: 0, settled: 0 };
  const client = deps.client ?? createPlayClient(env);
  const state = await env.SITES.get<{ lastMs: number }>("play:sync", "json");
  const since = state?.lastMs ? state.lastMs - SYNC_OVERLAP_MS : now.getTime() - VOIDED_LOOKBACK_MS;
  const out: SyncResult = { revoked: 0, settled: 0 };
  let complete = true;
  try {
    const voided = await client.voided(Math.max(since, now.getTime() - VOIDED_LOOKBACK_MS));
    for (const v of voided) {
      if (!v.purchaseToken) continue;
      const hash = await tokenHash(v.purchaseToken);
      const rec = await env.SITES.get<TokenRecord>(tokKey(hash), "json");
      if (!rec || rec.state === "revoked") continue;
      if (out.revoked >= MAX_REVOKES_PER_TICK) {
        complete = false;
        break;
      }
      if (rec.granted) {
        const site = await deps.loadSite(rec.slug);
        if (site) await deps.saveSite({ ...site, billing: revokePlayGrant(billingOf(site), rec, now), updatedAt: now.toISOString() } as S);
      }
      await putRec(env, hash, { ...rec, state: "revoked", revokedAt: now.toISOString() });
      out.revoked++;
      console.log("play_purchase_revoked", { slug: rec.slug, orderId: rec.orderId });
    }
  } catch (e) {
    out.error = String(e);
    complete = false;
    warn(`play voided sync failed: ${out.error}`);
  }
  // Applied purchases whose acknowledge/consume failed: Google refunds unacknowledged ones after 3 days, so retry.
  try {
    const list = await env.SITES.list<{ state?: string; settled?: boolean }>({ prefix: "play:tok:" });
    const open = list.keys.filter((k) => k.metadata?.state === "applied" && !k.metadata?.settled).slice(0, MAX_SETTLES_PER_TICK);
    for (const k of open) {
      const rec = await env.SITES.get<TokenRecord>(k.name, "json");
      if (!rec || rec.state !== "applied" || rec.settled) continue;
      try {
        await settle(client, rec, rec.token);
        await putRec(env, k.name.slice("play:tok:".length), { ...rec, settled: true });
        out.settled++;
      } catch (e) {
        warn(`play settle retry failed for ${rec.orderId ?? "?"}: ${String(e)}`);
      }
    }
  } catch (e) {
    warn(`play settle scan failed: ${String(e)}`);
  }
  await env.SITES.put("play:sync", JSON.stringify({ lastMs: complete ? now.getTime() : (state?.lastMs ?? 0), at: now.toISOString(), ...(out.error ? { error: out.error } : {}) }));
  return out;
}

// ---------------------------------------------------------------------------
// /metrics row

export async function playMetrics(env: KvEnv): Promise<Record<string, unknown>> {
  if (!playEnabled(env)) return { enabled: false };
  let applied = 0, revoked = 0, unsettled = 0, test = 0;
  let cursor: string | undefined;
  do {
    const page: KVNamespaceListResult<{ state?: string; settled?: boolean; test?: boolean }> = await env.SITES.list({ prefix: "play:tok:", ...(cursor ? { cursor } : {}) });
    for (const k of page.keys) {
      const m = k.metadata ?? {};
      if (m.state === "applied") {
        applied++;
        if (!m.settled) unsettled++;
        if (m.test) test++;
      } else if (m.state === "revoked") revoked++;
    }
    cursor = page.list_complete ? undefined : (page as { cursor?: string }).cursor;
  } while (cursor);
  const sync = await env.SITES.get<{ at?: string; error?: string }>("play:sync", "json");
  return { enabled: true, configured: playConfigured(env), applied, revoked, unsettled, testPurchases: test, lastSyncAt: sync?.at ?? null, lastSyncError: sync?.error ?? null };
}

