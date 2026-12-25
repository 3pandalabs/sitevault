// Ambassador referral program (src/ambassador.ts): code rules, cookies, flags,
// qualification, and the D1 flow end to end against a real SQLite (node:sqlite).
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import * as A from "../src/ambassador.js";

const DAY = 86_400_000;
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => { exec(s: string): void; prepare(s: string): { run(...a: unknown[]): { changes: number }; get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] } } };

/** A D1-shaped wrapper over node:sqlite with the real migration applied. */
function sqliteD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0002_ambassador.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0003_ambassador_actions.sql", import.meta.url), "utf8"));
  const d1 = {
    db,
    prepare(sql: string) {
      let args: unknown[] = [];
      const st = {
        bind(...a: unknown[]) {
          args = a;
          return st;
        },
        async run() {
          return { meta: { changes: db.prepare(sql).run(...(args as never[])).changes } };
        },
        async first() {
          return db.prepare(sql).get(...(args as never[])) ?? null;
        },
        async all() {
          return { results: db.prepare(sql).all(...(args as never[])) };
        },
      };
      return st;
    },
  };
  return d1;
}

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
      return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    },
  };
}

describe("codes and cookies", () => {
  it("normalises and validates codes (A-Z0-9, 4-20)", () => {
    expect(A.cleanRefCode(" ab12cd ")).toBe("AB12CD");
    expect(A.cleanRefCode("abc")).toBeNull();
    expect(A.cleanRefCode("a".repeat(21))).toBeNull();
    expect(A.cleanRefCode("a".repeat(20))).toBe("A".repeat(20));
    expect(A.cleanRefCode("AB-12")).toBeNull();
    expect(A.cleanRefCode("<script>")).toBeNull();
    expect(A.cleanRefCode(null)).toBeNull();
  });
  it("sets sv_ref and sv_dev on a first ?ref=, never overwrites (first code wins)", () => {
    const set = A.ambassadorCookiesToSet(new URL("https://x.test/?ref=helper1"), "", () => "a".repeat(32));
    expect(set).toHaveLength(2);
    expect(set[0]).toMatch(/^sv_ref=HELPER1; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
    expect(set[1]).toContain(`sv_dev=${"a".repeat(32)}`);
    expect(A.ambassadorCookiesToSet(new URL("https://x.test/?ref=OTHER9"), "sv_ref=HELPER1", () => "b".repeat(32))).toEqual([]);
    expect(A.ambassadorCookiesToSet(new URL("https://x.test/?ref=no"), "", () => "c".repeat(32))).toEqual([]);
    expect(A.ambassadorCookiesToSet(new URL("https://x.test/"), "", () => "c".repeat(32))).toEqual([]);
    // an existing device cookie is kept
    expect(A.ambassadorCookiesToSet(new URL("https://x.test/?ref=HELPER1"), `sv_dev=${"d".repeat(32)}`, () => "e".repeat(32))).toHaveLength(1);
  });
  it("reads the cookies back and counts a click only for a code not already carried", () => {
    expect(A.ambassadorCodeFromCookies("a=1; sv_ref=HELPER1; b=2")).toBe("HELPER1");
    expect(A.ambassadorCodeFromCookies("sv_ref=bad!")).toBeNull();
    expect(A.deviceIdFromCookies(`sv_dev=${"a".repeat(32)}`)).toBe("a".repeat(32));
    expect(A.deviceIdFromCookies("sv_dev=short")).toBeNull();
    expect(A.ambassadorClickCode(new URL("https://x.test/?ref=helper1"), "")).toBe("HELPER1");
    expect(A.ambassadorClickCode(new URL("https://x.test/?ref=helper1"), "sv_ref=HELPER1")).toBeNull();
  });
  it("adds referrer=ref%3DCODE to the Play link only", () => {
    const play = "https://play.google.com/store/apps/details?id=com.threepandalabs.sitevault";
    const page = `<a href="${play}">Get</a><a href="https://example.test">x</a>`;
    expect(A.playLinksWithReferrer(page, play, "HELPER1")).toContain(`${play}&amp;referrer=ref%3DHELPER1">`);
    expect(A.playLinksWithReferrer(page, play, null)).toBe(page);
  });
});

describe("networks, hashes and flags", () => {
  it("takes the IPv4 /24 and IPv6 /48", () => {
    expect(A.networkPrefix("203.0.113.77")).toBe("203.0.113.0/24");
    expect(A.networkPrefix("::ffff:203.0.113.77")).toBe("203.0.113.0/24");
    expect(A.networkPrefix("2001:db8:abcd:12::1")).toBe("2001:db8:abcd::/48");
    expect(A.networkPrefix("nope")).toBeNull();
    expect(A.networkPrefix("300.1.1.1")).toBeNull();
    expect(A.networkPrefix(null)).toBeNull();
  });
  it("hashes are salted, deterministic and never contain the input", async () => {
    const h = await A.saltedHash("s1", "net", "203.0.113.0/24");
    expect(h).toMatch(/^[a-f0-9]{64}$/);
    expect(h).toBe(await A.saltedHash("s1", "net", "203.0.113.0/24"));
    expect(h).not.toBe(await A.saltedHash("s2", "net", "203.0.113.0/24"));
    expect(h).not.toBe(await A.saltedHash("s1", "dev", "203.0.113.0/24"));
  });
  it("flags the 4th sign-up from a network in 24 h, and a repeat device", () => {
    expect(A.signupFlagReason({ earlierOnDevice: 0, earlierBurst: 2 })).toBeNull();
    expect(A.signupFlagReason({ earlierOnDevice: 0, earlierBurst: 3 })).toBe("ip_burst");
    expect(A.signupFlagReason({ earlierOnDevice: 1, earlierBurst: 3 })).toBe("same_device");
  });
});

describe("qualification rules", () => {
  const base = { signupAt: 0, flagReason: null, activatedAt: 1, paidAt: 5 * DAY, refundedAt: null };
  it("needs payment within 30 days, no flag, no refund, and the 14-day window over", () => {
    expect(A.isQualified(base, 20 * DAY)).toBe(true);
    expect(A.isQualified(base, 18 * DAY)).toBe(false); // refund window still open
    expect(A.isQualified({ ...base, paidAt: 30 * DAY }, 60 * DAY)).toBe(true);
    expect(A.isQualified({ ...base, paidAt: 31 * DAY }, 60 * DAY)).toBe(false);
    expect(A.isQualified({ ...base, paidAt: null }, 60 * DAY)).toBe(false);
    expect(A.isQualified({ ...base, flagReason: "same_device" }, 60 * DAY)).toBe(false);
    expect(A.isQualified({ ...base, refundedAt: 6 * DAY }, 60 * DAY)).toBe(false);
  });
  it("a refund only cancels inside 14 days of the payment", () => {
    expect(A.refundCancels(0, 14 * DAY)).toBe(true);
    expect(A.refundCancels(0, 15 * DAY)).toBe(false);
  });
  it("gives 10 points per qualified customer", () => expect(A.AMBASSADOR_POINTS).toBe(10));
  it("reads Stripe refund/dispute events only", () => {
    expect(A.refundRefs({ type: "charge.refunded", data: { object: { id: "ch_1", payment_intent: "pi_1", invoice: "in_1", amount_refunded: 500 } } })).toEqual(["ch_1", "pi_1", "in_1"]);
    expect(A.refundRefs({ type: "charge.refunded", data: { object: { id: "ch_1", amount_refunded: 0 } } })).toEqual([]);
    expect(A.refundRefs({ type: "charge.dispute.created", data: { object: { charge: "ch_2", payment_intent: "pi_2" } } })).toEqual(["ch_2", "pi_2"]);
    expect(A.refundRefs({ type: "invoice.paid", data: { object: { id: "in_1" } } })).toEqual([]);
  });
});

describe("D1 flow (real SQLite)", () => {
  it("tags once, flags repeats, qualifies after the refund window, drops a refunded one", async () => {
    const d1 = sqliteD1();
    const db = d1 as unknown as D1Database;
    const t0 = 1_800_000_000_000;
    const su = (id: string, code: string, dev: string | null, ip: string | null, at = t0) => A.recordSignup(db, "salt", { accountId: id, code, deviceId: dev, ip, now: at });
    await su("a1", "HELPER1", "d1".repeat(16), "198.51.100.5");
    await su("a1", "OTHER99", "x".repeat(32), "198.51.100.5"); // tag never changes
    await su("a2", "HELPER1", "d2".repeat(16), "198.51.100.6");
    await su("a3", "HELPER1", "d3".repeat(16), "198.51.100.7");
    await su("a4", "HELPER1", "d4".repeat(16), "198.51.100.8"); // 4th from the /24 in 24 h
    await su("a5", "HELPER1", "d1".repeat(16), "192.0.2.1"); // same device as a1
    const rows = d1.db.prepare("SELECT account_id, ref_code, flag_reason, device_hash, net_hash FROM ambassador_accounts ORDER BY account_id").all() as Record<string, string | null>[];
    expect(rows.map((r) => [r.account_id, r.ref_code, r.flag_reason])).toEqual([
      ["a1", "HELPER1", null],
      ["a2", "HELPER1", null],
      ["a3", "HELPER1", null],
      ["a4", "HELPER1", "ip_burst"],
      ["a5", "HELPER1", "same_device"],
    ]);
    // only hashes are stored
    expect(JSON.stringify(rows)).not.toContain("198.51.100");
    expect(JSON.stringify(rows)).not.toContain("d1d1d1");

    await A.markActivated(db, "a1", t0 + DAY);
    await A.markActivated(db, "a2", t0 + DAY);
    await A.markPaid(db, "a1", ["in_1", "pi_1"], t0 + 2 * DAY);
    await A.markPaid(db, "a2", ["in_2", "pi_2"], t0 + 2 * DAY);
    await A.markPaid(db, "a1", ["in_9"], t0 + 9 * DAY); // renewal: first payment stays
    await A.markPaid(db, "a4", ["in_4"], t0 + 2 * DAY); // flagged: stored but never counted
    await A.markRefunded(db, ["pi_2"], t0 + 5 * DAY); // refunded inside 14 days
    await A.markRefunded(db, ["pi_1"], t0 + 40 * DAY); // too late to cancel

    let m = await A.referralMetrics(db, t0 + 10 * DAY); // payment is under 14 days old
    expect(m).toMatchObject([{ code: "HELPER1", signups: 5, activated: 2, qualified: 0, flagged: 2 }]);
    m = await A.referralMetrics(db, t0 + 17 * DAY);
    expect(m).toMatchObject([{ code: "HELPER1", signups: 5, activated: 2, qualified: 1, flagged: 2 }]);
    expect(Object.keys(m[0]!).sort()).toEqual(["actions", "activated", "code", "flagged", "qualified", "signups"]);
  });
  it("a payment after 30 days of sign-up does not qualify", async () => {
    const db = sqliteD1() as unknown as D1Database;
    await A.recordSignup(db, "s", { accountId: "b1", code: "LATE1", deviceId: null, ip: null, now: 0 });
    await A.markPaid(db, "b1", [], 31 * DAY);
    expect(await A.referralMetrics(db, 100 * DAY)).toMatchObject([{ code: "LATE1", signups: 1, activated: 1, qualified: 0, flagged: 0 }]);
  });
  it("fails open with no database or a broken one", async () => {
    await expect(A.recordSignup(undefined, "s", { accountId: "x", code: "ABCD", deviceId: null, ip: null, now: 0 })).resolves.toBeUndefined();
    expect(await A.referralMetrics(undefined, 0)).toEqual([]);
    const broken = { prepare: () => { throw new Error("down"); } } as unknown as D1Database;
    await expect(A.markPaid(broken, "x", [], 0)).resolves.toBeUndefined();
    expect(await A.referralMetrics(broken, 0)).toEqual([]);
  });
});

// ---- Worker level --------------------------------------------------------------
const ORIGIN = "https://sitevault.test";
const ADV = "https://api-internal.advault.test";
const WHSEC = "whsec_ambassador_test";
const PLAY = "https://play.google.com/store/apps/details?id=com.threepandalabs.sitevault";
let env: Record<string, unknown>;
let d1: ReturnType<typeof sqliteD1>;
let pending: Promise<unknown>[];
let fetched: { url: string; body: string; origin: string | null }[];
const ctx = () => ({ waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} }) as unknown as ExecutionContext;
async function call(url: string, init: RequestInit = {}) {
  const res = await worker.fetch(new Request(url, init) as never, env as never, ctx());
  await Promise.all(pending);
  return res;
}
const BROWSER = { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537.36" };

beforeEach(() => {
  d1 = sqliteD1();
  pending = [];
  fetched = [];
  env = { SITES: memoryKv(), PHOTOS: { async put() {}, async head() { return null; }, async get() { return null; }, async delete() {} }, STATS: d1, PUBLIC_ORIGIN: ORIGIN, INTERNAL_TOKEN: "tok", METRICS_TOKEN: "mt", ADVAULT_API_URL: ADV, BILLING: "off", STRIPE_WEBHOOK_SECRET: WHSEC, SITES_DOMAIN: "3pandasite.test" };
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    fetched.push({ url: u, body: String(init?.body ?? ""), origin: new Headers(init?.headers).get("origin") });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("worker: capture, click, Play link", () => {
  it("sets the cookies, beacons one click to /ref/click, and tags the Play link", async () => {
    const res = await call(`${ORIGIN}/faq?ref=helper1`, { headers: BROWSER });
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("sv_ref=HELPER1;"))).toBe(true);
    expect(cookies.some((c) => /^sv_dev=[a-f0-9]{32};/.test(c))).toBe(true);
    const click = fetched.find((f) => f.url === "https://counts.3pandalabs.com/ref/click");
    expect(JSON.parse(click!.body)).toEqual({ app: "sitevault", code: "HELPER1" });
    expect(click!.origin).toBe("https://sitevault.3pandalabs.com");
    expect(await res.text()).toContain(`${PLAY}&amp;referrer=ref%3DHELPER1`);
    // next page with the cookie: no new cookie, no new click, Play link still tagged
    fetched = [];
    const again = await call(`${ORIGIN}/faq?ref=OTHER99`, { headers: { ...BROWSER, cookie: "sv_ref=HELPER1" } });
    expect(again.headers.getSetCookie().some((c) => c.startsWith("sv_ref="))).toBe(false);
    expect(fetched.some((f) => f.url.includes("/ref/click"))).toBe(false);
    expect(await again.text()).toContain("referrer=ref%3DHELPER1");
  });
  it("ignores bad codes and bots, and leaves visitors without a code alone", async () => {
    const bad = await call(`${ORIGIN}/faq?ref=ab`, { headers: BROWSER });
    expect(bad.headers.getSetCookie().some((c) => c.startsWith("sv_ref="))).toBe(false);
    expect(await bad.text()).not.toContain("referrer=ref");
    await call(`${ORIGIN}/faq?ref=HELPER2`, { headers: { "user-agent": "Googlebot/2.1" } });
    expect(fetched.some((f) => f.url.includes("/ref/click"))).toBe(false);
  });
});

describe("worker: sign-up tag, metrics, privacy", () => {
  async function signup(email: string, cookie: string, ip: string) {
    const body = new URLSearchParams({ email, password: "correct-horse-battery" });
    return call(`${ORIGIN}/signup`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie, "cf-connecting-ip": ip, ...BROWSER }, body });
  }
  it("tags a referred sign-up once, flags a repeat device, and /metrics shows counts only", async () => {
    const dev = "f".repeat(32);
    await signup("one@example.test", `sv_ref=HELPER1; sv_dev=${dev}`, "198.51.100.5");
    await signup("two@example.test", `sv_ref=HELPER1; sv_dev=${dev}`, "198.51.100.9");
    await signup("three@example.test", "", "198.51.100.10"); // no code: no row
    const rows = d1.db.prepare("SELECT ref_code, flag_reason FROM ambassador_accounts ORDER BY signup_at, account_id").all() as { ref_code: string; flag_reason: string | null }[];
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.flag_reason).sort()).toEqual([null, "same_device"].sort());
    const res = await call(`${ORIGIN}/metrics`, { headers: { authorization: "Bearer mt" } });
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.app).toBe("sitevault");
    expect(body.counts).toBeTruthy();
    expect(body.referrals).toMatchObject([{ code: "HELPER1", signups: 2, activated: 0, qualified: 0, flagged: 1 }]);
    expect(JSON.stringify(body)).not.toContain("example.test");
  });
  it("/metrics keeps its shape with no referrals, and still needs the token", async () => {
    const ok = (await (await call(`${ORIGIN}/metrics`, { headers: { authorization: "Bearer mt" } })).json()) as Record<string, unknown>;
    expect(ok.referrals).toEqual([]);
    expect(Object.keys(ok)).toEqual(expect.arrayContaining(["app", "collectedAt", "uptimeSeconds", "counts", "traffic", "process", "database"]));
    expect((await call(`${ORIGIN}/metrics`)).status).toBe(401);
  });
  it("the privacy page has the referral paragraph and says there is no reward", async () => {
    const page = await (await call(`${ORIGIN}/privacy`, { headers: BROWSER })).text();
    expect(page).toContain("Ambassador referral codes");
    expect(page).toContain("sv_ref");
    expect(page).toContain("no reward or discount");
  });
});

describe("worker: Stripe refunds", () => {
  function sign(payload: string): string {
    const t = Math.floor(Date.now() / 1000);
    return `t=${t},v1=${createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex")}`;
  }
  it("a refund within 14 days of the first payment cancels the referral", async () => {
    const db = d1 as unknown as D1Database;
    const now = Date.now();
    await A.recordSignup(db, "tok", { accountId: "acct1", code: "HELPER1", deviceId: null, ip: null, now: now - 3 * DAY });
    await A.markPaid(db, "acct1", ["ch_1", "pi_1", "in_1"], now - 2 * DAY);
    const payload = JSON.stringify({ id: "evt_r1", type: "charge.refunded", data: { object: { id: "ch_1", payment_intent: "pi_1", amount_refunded: 2900 } } });
    const res = await call(`${ORIGIN}/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": sign(payload) }, body: payload });
    expect(res.status).toBe(200);
    const row = d1.db.prepare("SELECT refunded_at FROM ambassador_accounts WHERE account_id = 'acct1'").get() as { refunded_at: number | null };
    expect(row.refunded_at).toBeGreaterThan(0);
  });
});

describe("worker: first paid website", () => {
  const ADV_ID = "11111111-2222-3333-4444-555555555555";
  it("an invoice.paid on a referred owner's live site marks the first payment (once), activation too", async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ businessName: "Green Lawns", category: "landscaping", phone: "(555) 201-0000", city: "Edison", ownerAdvaultUserId: ADV_ID, ownerEmail: "owner@lawns.test" })) form.set(k, v);
    const made = await call(`${ORIGIN}/api/internal/sites`, { method: "POST", headers: { authorization: "Bearer tok" }, body: form });
    const { slug } = (await made.json()) as { slug: string };
    const kv = env.SITES as ReturnType<typeof memoryKv>;
    const accountId = await kv.get(`acctadv:${ADV_ID}`);
    expect(accountId).toBeTruthy();
    const db = d1 as unknown as D1Database;
    await A.recordSignup(db, "tok", { accountId: accountId as string, code: "HELPER1", deviceId: null, ip: null, now: Date.now() - DAY });
    const send = async (id: string, inv: string) => {
      const payload = JSON.stringify({ id, type: "invoice.paid", data: { object: { id: inv, amount_paid: 4900, currency: "usd", payment_intent: `pi_${inv}`, parent: { subscription_details: { metadata: { app: "sitevault", slug, plan: "pro" }, subscription: "sub_1" } }, lines: { data: [] } } } });
      const t = Math.floor(Date.now() / 1000);
      const sig = `t=${t},v1=${createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex")}`;
      return call(`${ORIGIN}/webhooks/stripe`, { method: "POST", body: payload, headers: { "stripe-signature": sig } });
    };
    expect((await send("evt_p1", "in_first")).status).toBe(200);
    const row = () => d1.db.prepare("SELECT paid_at, activated_at FROM ambassador_accounts").get() as { paid_at: number; activated_at: number };
    const first = row();
    expect(first.paid_at).toBeGreaterThan(0);
    expect(first.activated_at).toBeGreaterThan(0);
    await send("evt_p2", "in_renew");
    expect(row().paid_at).toBe(first.paid_at);
    const refs = (d1.db.prepare("SELECT ref FROM ambassador_payments ORDER BY ref").all() as { ref: string }[]).map((r) => r.ref);
    expect(refs).toEqual(["in_first", "pi_in_first"]);
  });
});

describe("ambassador actions", () => {
  const db = () => d1 as unknown as D1Database;
  const metrics = async () => {
    const res = await call(`${ORIGIN}/metrics`, { headers: { authorization: "Bearer mt" } });
    return (await res.json()) as { referrals: A.ReferralRow[]; program: { points: Record<string, number> } };
  };
  it("counts distinct tagged accounts per code, set once, flagged excluded, no PII", async () => {
    const now = Date.now();
    await A.recordSignup(db(), "tok", { accountId: "a1", code: "HELPER1", deviceId: "d".repeat(32), ip: "1.2.3.4", now: now - 5 * DAY });
    await A.recordSignup(db(), "tok", { accountId: "a2", code: "HELPER1", deviceId: null, ip: null, now: now - 5 * DAY });
    await A.recordSignup(db(), "tok", { accountId: "a3", code: "HELPER1", deviceId: "d".repeat(32), ip: null, now: now - 5 * DAY }); // same device: flagged
    for (const id of ["a1", "a2", "a3", "untagged"]) {
      await A.markSitePublished(db(), id, now - 4 * DAY);
      await A.markSitePublished(db(), id, now - 3 * DAY); // repeat
      await A.markDomainConnected(db(), id, now - 3 * DAY);
      await A.markDomainConnected(db(), id, now - 2 * DAY);
    }
    const first = d1.db.prepare("SELECT site_published_at AS s FROM ambassador_accounts WHERE account_id = 'a1'").get() as { s: number };
    expect(first.s).toBe(now - 4 * DAY); // set once
    // renewal needs a first payment and no refund
    await A.markRenewed(db(), "a1", now - DAY); // no payment yet: ignored
    await A.markPaid(db(), "a1", ["in_1"], now - 4 * DAY);
    await A.markPaid(db(), "a2", ["in_2"], now - 4 * DAY);
    await A.markRefunded(db(), ["in_2"], now - 3 * DAY);
    await A.markRenewed(db(), "a1", now - DAY);
    await A.markRenewed(db(), "a1", now);
    await A.markRenewed(db(), "a2", now - DAY); // refunded: ignored
    const m = await metrics();
    expect(m.referrals).toHaveLength(1);
    const r = m.referrals[0]!;
    expect(r).toMatchObject({ code: "HELPER1", signups: 3, flagged: 1, actions: { site_published: 2, domain_connected: 2, renewed_second_month: 1 } });
    expect(Object.keys(r).sort()).toEqual(["actions", "activated", "code", "flagged", "qualified", "signups"]);
    expect(Object.keys(r.actions).sort()).toEqual(["domain_connected", "renewed_second_month", "site_published"]);
    expect(JSON.stringify(m)).not.toMatch(/a1|a2|a3|d{32}|1\.2\.3/);
    expect(m.program.points).toEqual({ qualified: 10, site_published: 3, domain_connected: 3, renewed_second_month: 5 });
  });
  it("is a no-op for untagged accounts and with no database", async () => {
    await A.markSitePublished(db(), "nobody", Date.now());
    expect((d1.db.prepare("SELECT COUNT(*) AS n FROM ambassador_accounts").get() as { n: number }).n).toBe(0);
    await expect(A.markRenewed(undefined, "x", 1)).resolves.toBeUndefined();
    await expect(A.markDomainConnected(undefined, "x", 1)).resolves.toBeUndefined();
  });
  it("a subscription_cycle invoice marks the renewal once; the first invoice does not", async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ businessName: "Green Lawns", category: "landscaping", phone: "(555) 201-0000", city: "Edison", ownerAdvaultUserId: "11111111-2222-3333-4444-555555555555", ownerEmail: "owner@lawns.test" })) form.set(k, v);
    const made = await call(`${ORIGIN}/api/internal/sites`, { method: "POST", headers: { authorization: "Bearer tok" }, body: form });
    const { slug } = (await made.json()) as { slug: string };
    const accountId = (await (env.SITES as ReturnType<typeof memoryKv>).get("acctadv:11111111-2222-3333-4444-555555555555")) as string;
    await A.recordSignup(db(), "tok", { accountId, code: "HELPER1", deviceId: null, ip: null, now: Date.now() - DAY });
    const send = async (id: string, inv: string, reason: string) => {
      const payload = JSON.stringify({ id, type: "invoice.paid", data: { object: { id: inv, billing_reason: reason, amount_paid: 4900, currency: "usd", payment_intent: `pi_${inv}`, parent: { subscription_details: { metadata: { app: "sitevault", slug, plan: "pro" }, subscription: "sub_1" } }, lines: { data: [] } } } });
      const t = Math.floor(Date.now() / 1000);
      const sig = `t=${t},v1=${createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex")}`;
      return call(`${ORIGIN}/webhooks/stripe`, { method: "POST", body: payload, headers: { "stripe-signature": sig } });
    };
    const row = () => d1.db.prepare("SELECT site_published_at AS s, renewed_at AS r FROM ambassador_accounts").get() as { s: number | null; r: number | null };
    await send("evt_c1", "in_a", "subscription_create");
    expect(row().s).toBeGreaterThan(0);
    expect(row().r).toBeNull();
    await send("evt_c2", "in_b", "subscription_cycle");
    const r1 = row().r;
    expect(r1).toBeGreaterThan(0);
    await send("evt_c3", "in_c", "subscription_cycle");
    expect(row().r).toBe(r1);
  });
});
