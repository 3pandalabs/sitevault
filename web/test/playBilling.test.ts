// India Google Play purchases: verify route + refund sync, with Play mocked.
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { applyPlayGrant, playMetrics, playPurchaseProblem, playSync, playVerify, revokePlayGrant, PLAY_SYNC_CRON, type PlayDeps } from "../src/playBilling.js";
import { siteState, billingOf, type Billing, type BillingConfig } from "../src/billing.js";
import type { PlayClient, PlayPurchase, VoidedPurchase } from "../src/play.js";

const NOW = new Date("2026-12-26T10:00:00Z");
const DAY = 86_400_000;
const CFG: BillingConfig = { on: true, earlyAccessUntil: "2027-01-31" };

function memoryKv() {
  const data = new Map<string, { value: string; metadata?: unknown }>();
  return {
    data,
    async get(key: string, type?: string) {
      const e = data.get(key);
      if (!e) return null;
      return type === "json" ? JSON.parse(e.value) : e.value;
    },
    async put(key: string, value: string, opts?: { metadata?: unknown }) {
      data.set(key, { value, metadata: opts?.metadata });
    },
    async delete(key: string) {
      data.delete(key);
    },
    async list({ prefix = "" }: { prefix?: string } = {}) {
      return { keys: [...data.entries()].filter(([k]) => k.startsWith(prefix)).map(([name, e]) => ({ name, metadata: e.metadata })), list_complete: true };
    },
  };
}

type FakeSite = { slug: string; status: string; billing?: Billing; updatedAt?: string };
const pending = (): Billing => ({ status: "pending", plan: "basic", buildPaid: false, paidUntil: null, renewing: false, credits: 2 });

function fakePlay(purchase: PlayPurchase | null) {
  const calls: string[] = [];
  let voided: VoidedPurchase[] = [];
  const client: PlayClient = {
    async get() {
      calls.push("get");
      return purchase;
    },
    async acknowledge() {
      calls.push("ack");
    },
    async consume() {
      calls.push("consume");
    },
    async voided() {
      calls.push("voided");
      return voided;
    },
  };
  return { client, calls, setVoided: (v: VoidedPurchase[]) => (voided = v), setPurchase: (p: PlayPurchase | null) => (purchase = p) };
}

const GOOD: PlayPurchase = { purchaseState: 0, regionCode: "IN", orderId: "GPA.1", acknowledgementState: 0, consumptionState: 0 };
const TOKEN = "purchase-token-aaaaaaaaaa";

let kv: ReturnType<typeof memoryKv>;
let sites: Map<string, FakeSite>;
let env: { SITES: KVNamespace; BILLING: string; PLAY_BILLING: string; PLAY_SERVICE_ACCOUNT_JSON: string };
let play: ReturnType<typeof fakePlay>;
let warns: string[];

const deps = (): PlayDeps<FakeSite> => ({
  authorize: async (slug, key) => (key === "good-key" ? (sites.get(slug) ?? null) : null),
  loadSite: async (slug) => sites.get(slug) ?? null,
  saveSite: async (s) => void sites.set(s.slug, s),
  client: play.client,
  now: () => NOW,
  warn: (m) => void warns.push(m),
});
const post = (body: object, d = deps()) =>
  playVerify(new Request("https://sitevault.test/api/billing/play/verify", { method: "POST", body: JSON.stringify(body) }), env, d);
const verify = (over: object = {}) => post({ slug: "wash", key: "good-key", productId: "sv_in_basic_1y", purchaseToken: TOKEN, ...over });

beforeEach(() => {
  kv = memoryKv();
  sites = new Map([["wash", { slug: "wash", status: "live", billing: pending() }]]);
  env = { SITES: kv as unknown as KVNamespace, BILLING: "on", PLAY_BILLING: "on", PLAY_SERVICE_ACCOUNT_JSON: '{"client_email":"a@b","private_key":"k"}' };
  play = fakePlay(GOOD);
  warns = [];
});

describe("pure billing decisions", () => {
  it("grants a year after the time still paid, never shortening", () => {
    const b = applyPlayGrant(pending(), "basic", 365, NOW);
    expect(b).toMatchObject({ status: "active", plan: "basic", buildPaid: true, renewing: false, paidUntil: new Date(NOW.getTime() + 365 * DAY).toISOString() });
    const again = applyPlayGrant(b, "pro", 365, NOW);
    expect(again.paidUntil).toBe(new Date(NOW.getTime() + 730 * DAY).toISOString());
    expect(again.plan).toBe("pro");
  });
  it("refuses comped, Stripe-renewing and Pro-to-Basic downgrade", () => {
    const active = applyPlayGrant(pending(), "pro", 365, NOW);
    expect(playPurchaseProblem({ ...pending(), comp: true }, "basic", NOW)).toBe("comped");
    expect(playPurchaseProblem({ ...active, renewing: true }, "pro", NOW)).toBe("stripe_subscription_active");
    expect(playPurchaseProblem(active, "basic", NOW)).toBe("would_downgrade");
    expect(playPurchaseProblem(active, "pro", NOW)).toBeNull();
    expect(playPurchaseProblem(pending(), "basic", NOW)).toBeNull();
  });
  it("a refunded first purchase pauses at once; a renewal just loses its year", () => {
    const first = applyPlayGrant(pending(), "basic", 365, NOW);
    const r1 = revokePlayGrant(first, { days: 365, prevPaidUntil: null }, NOW);
    expect(siteState({ billing: r1 }, CFG, NOW)).toBe("paused");
    const prev = new Date(NOW.getTime() + 30 * DAY).toISOString();
    const renewed = applyPlayGrant({ ...first, paidUntil: prev }, "basic", 365, NOW);
    const r2 = revokePlayGrant(renewed, { days: 365, prevPaidUntil: prev }, NOW);
    expect(r2.paidUntil).toBe(prev);
    expect(siteState({ billing: r2 }, CFG, NOW)).toBe("live");
  });
});

describe("POST verify", () => {
  it("publishes a year, acknowledges and consumes", async () => {
    const res = await verify();
    expect(res.status).toBe(200);
    const j = (await res.json()) as { paidUntil: string; settled: boolean; plan: string };
    expect(j).toMatchObject({ plan: "basic", settled: true, paidUntil: new Date(NOW.getTime() + 365 * DAY).toISOString() });
    expect(sites.get("wash")!.billing).toMatchObject({ status: "active", plan: "basic", buildPaid: true, renewing: false });
    expect(siteState(sites.get("wash")!, CFG, NOW)).toBe("live");
    expect(play.calls).toContain("ack");
    expect(play.calls).toContain("consume");
  });

  it("is idempotent: the same token twice extends once", async () => {
    await verify();
    const again = await verify();
    expect(again.status).toBe(200);
    expect(sites.get("wash")!.billing!.paidUntil).toBe(new Date(NOW.getTime() + 365 * DAY).toISOString());
    expect(play.calls.filter((c) => c === "ack").length).toBe(1);
  });

  it("never applies one token to a second site", async () => {
    sites.set("other", { slug: "other", status: "live", billing: pending() });
    await verify();
    const res = await verify({ slug: "other" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("purchase_already_used");
    expect(sites.get("other")!.billing!.status).toBe("pending");
  });

  it("rejects a purchase outside India and leaves nothing behind", async () => {
    play.setPurchase({ ...GOOD, regionCode: "US" });
    const res = await verify();
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("region_not_supported");
    expect(sites.get("wash")!.billing!.status).toBe("pending");
    expect([...kv.data.keys()].filter((k) => k.startsWith("play:tok:"))).toEqual([]);
  });

  it("rejects unknown products and bad input before calling Google", async () => {
    expect((await verify({ productId: "sv_us_basic" })).status).toBe(400);
    expect((await verify({ purchaseToken: "short" })).status).toBe(400);
    expect(play.calls).toEqual([]);
  });

  it("needs the owner (edit key or session)", async () => {
    expect((await verify({ key: "wrong" })).status).toBe(403);
    expect(play.calls).toEqual([]);
  });

  it("answers 202 pending for a slow payment, grants nothing, and works on retry", async () => {
    play.setPurchase({ ...GOOD, purchaseState: 2 });
    const res = await verify();
    expect(res.status).toBe(202);
    expect(sites.get("wash")!.billing!.status).toBe("pending");
    expect([...kv.data.keys()].filter((k) => k.startsWith("play:tok:"))).toEqual([]);
    play.setPurchase(GOOD);
    expect((await verify()).status).toBe(200);
    expect(sites.get("wash")!.billing!.status).toBe("active");
  });

  it("rejects canceled, unknown and already-consumed tokens", async () => {
    play.setPurchase({ ...GOOD, purchaseState: 1 });
    expect((await verify()).status).toBe(400);
    play.setPurchase(null);
    expect((await verify()).status).toBe(400);
    play.setPurchase({ ...GOOD, consumptionState: 1 });
    expect((await verify()).status).toBe(409);
    expect(sites.get("wash")!.billing!.status).toBe("pending");
  });

  it("keeps the grant when acknowledge fails, and a replay settles it", async () => {
    const bad: PlayClient = { ...play.client, acknowledge: async () => { throw new Error("boom"); } };
    const r1 = await post({ slug: "wash", key: "good-key", productId: "sv_in_basic_1y", purchaseToken: TOKEN }, { ...deps(), client: bad });
    expect(((await r1.json()) as { settled: boolean }).settled).toBe(false);
    expect(sites.get("wash")!.billing!.status).toBe("active");
    expect(warns.length).toBe(1);
    expect(((await playMetrics(env)) as { unsettled: number }).unsettled).toBe(1);
    const r2 = await verify();
    expect(((await r2.json()) as { settled: boolean }).settled).toBe(true);
    expect(sites.get("wash")!.billing!.paidUntil).toBe(new Date(NOW.getTime() + 365 * DAY).toISOString());
  });

  it("refuses while a Stripe subscription renews, or when it would downgrade Pro", async () => {
    sites.set("wash", { slug: "wash", status: "live", billing: { ...applyPlayGrant(pending(), "basic", 365, NOW), renewing: true } });
    expect(((await (await verify()).json()) as { error: string }).error).toBe("stripe_subscription_active");
    sites.set("wash", { slug: "wash", status: "live", billing: applyPlayGrant(pending(), "pro", 365, NOW) });
    expect(((await (await verify()).json()) as { error: string }).error).toBe("would_downgrade");
  });

  it("a second token renews on top of the first year; Pro upgrades the plan", async () => {
    await verify();
    play.setPurchase({ ...GOOD, orderId: "GPA.2" });
    const res = await verify({ purchaseToken: "second-token-bbbbbbbb", productId: "sv_in_pro_1y" });
    expect(res.status).toBe(200);
    expect(sites.get("wash")!.billing).toMatchObject({ plan: "pro", paidUntil: new Date(NOW.getTime() + 730 * DAY).toISOString() });
  });

  it("is off (404) unless PLAY_BILLING is on, and 503 without a key", async () => {
    const off = { ...env, PLAY_BILLING: "off" };
    const r = await playVerify(new Request("https://x/", { method: "POST", body: "{}" }), off, deps());
    expect(r.status).toBe(404);
    const nokey = { ...env, PLAY_SERVICE_ACCOUNT_JSON: "" };
    const r2 = await playVerify(new Request("https://x/", { method: "POST", body: JSON.stringify({ slug: "wash", key: "good-key", productId: "sv_in_basic_1y", purchaseToken: "qqqqqqqqqqqq" }) }), nokey, deps());
    expect(r2.status).toBe(503);
  });
});

describe("refund sync", () => {
  it("revokes a voided purchase, pausing a first-purchase site, and is idempotent", async () => {
    await verify();
    play.setVoided([{ purchaseToken: TOKEN }, { purchaseToken: "unknown-token-xxxx" }]);
    const later = { ...deps(), now: () => new Date(NOW.getTime() + 2 * DAY) };
    const r = await playSync(env, later);
    expect(r).toMatchObject({ revoked: 1 });
    expect(siteState(sites.get("wash")!, CFG, later.now())).toBe("paused");
    expect((await playSync(env, later)).revoked).toBe(0);
    const m = (await playMetrics(env)) as { applied: number; revoked: number };
    expect(m).toMatchObject({ applied: 0, revoked: 1 });
    // a revoked token can't be replayed
    expect(((await (await verify()).json()) as { error: string }).error).toBe("purchase_refunded");
  });

  it("is a no-op when disabled or unconfigured", async () => {
    expect((await playSync({ ...env, PLAY_BILLING: "off" }, deps())).skipped).toBe("not_configured");
    expect(play.calls).toEqual([]);
  });

  it("records a Play outage without moving the watermark", async () => {
    const bad: PlayClient = { ...play.client, voided: async () => { throw new Error("down"); } };
    const r = await playSync(env, { ...deps(), client: bad });
    expect(r.error).toContain("down");
    expect(JSON.parse(kv.data.get("play:sync")!.value).lastMs).toBe(0);
  });

  it("retries settling an unsettled purchase", async () => {
    const bad: PlayClient = { ...play.client, consume: async () => { throw new Error("boom"); } };
    await post({ slug: "wash", key: "good-key", productId: "sv_in_basic_1y", purchaseToken: TOKEN }, { ...deps(), client: bad });
    const r = await playSync(env, deps());
    expect(r.settled).toBe(1);
    expect(((await playMetrics(env)) as { unsettled: number }).unsettled).toBe(0);
  });
});

describe("worker wiring", () => {
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  it("route answers 404 play_disabled by default", async () => {
    const wenv = { SITES: kv, PHOTOS: {}, PUBLIC_ORIGIN: "https://sitevault.test", BILLING: "on" } as never;
    const res = await worker.fetch(new Request("https://sitevault.test/api/billing/play/verify", { method: "POST", body: "{}" }), wenv, ctx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "play_disabled" });
  });
  it("the play cron runs the sync and not the backup", async () => {
    const wenv = { SITES: kv, PHOTOS: {}, PUBLIC_ORIGIN: "https://sitevault.test", PLAY_BILLING: "off" } as never;
    await worker.scheduled({ cron: PLAY_SYNC_CRON, scheduledTime: NOW.getTime() } as ScheduledController, wenv);
    expect(kv.data.size).toBe(0);
  });
  it("billingOf is still the source of truth", () => {
    expect(billingOf(sites.get("wash")!).status).toBe("pending");
  });
});
