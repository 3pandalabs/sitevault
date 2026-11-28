// Referral program, SiteVault side (src/referral.ts): the shared 3pl_ref
// cookie rules (first click wins, 60 days, .3pandalabs.com), the click count,
// the code sent with a sign-up, and paid Stripe events forwarded to AdVault
// (which holds the commissions). AdVault is a stubbed fetch.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { signUpShared } from "../src/accounts.js";
import { refClickCode, refCookieToSet, refFromCookies, referralPaymentFromStripe, REF_COOKIE_DAYS } from "../src/referral.js";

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
function memoryR2() {
  const data = new Map<string, ArrayBuffer>();
  return {
    async put(key: string, value: ArrayBuffer) {
      if (!key.startsWith("addr/")) data.set(key, value);
    },
    async head() {
      return null;
    },
    async get(key: string) {
      const v = data.get(key);
      return v ? { body: new Uint8Array(v), size: v.byteLength, httpMetadata: {} } : null;
    },
    async delete() {},
  };
}

const ORIGIN = "https://sitevault.test";
const ADV = "https://api-internal.advault.test";
const ADV_ID = "11111111-2222-3333-4444-555555555555";
const TOKEN = "internal-token";
const WHSEC = "whsec_sitevault_test";

let env: Record<string, unknown>;
let pending: Promise<unknown>[];
let calls: { url: string; body: Record<string, unknown> }[];
const ctx = () => ({ waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} }) as unknown as ExecutionContext;

beforeEach(() => {
  pending = [];
  calls = [];
  env = {
    SITES: memoryKv(),
    PHOTOS: memoryR2(),
    PUBLIC_ORIGIN: ORIGIN,
    SITES_DOMAIN: "3pandasite.test",
    INTERNAL_TOKEN: TOKEN,
    ADVAULT_API_URL: ADV,
    BILLING: "off",
    STRIPE_WEBHOOK_SECRET: WHSEC,
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
    return new Response(JSON.stringify({ ok: true, userId: ADV_ID, email: "x@y.test" }), { status: url.endsWith("/accounts") ? 201 : 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await worker.fetch(new Request(url, init) as never, env as never, ctx());
  await Promise.all(pending);
  return res;
}

describe("cookie rules", () => {
  const u = (s: string) => new URL(s);
  it("first click sets a 60-day cookie shared across 3pandalabs.com", () => {
    expect(refCookieToSet(u("https://sitevault.3pandalabs.com/?ref=abcd2345"), "")).toBe(
      "3pl_ref=ABCD2345; Path=/; Max-Age=5184000; SameSite=Lax; Domain=3pandalabs.com; Secure",
    );
    expect(REF_COOKIE_DAYS * 86_400).toBe(5_184_000);
  });
  it("first click wins: a later link changes nothing", () => {
    expect(refCookieToSet(u("https://sitevault.3pandalabs.com/?ref=ZZZZ9999"), "3pl_ref=ABCD2345")).toBeNull();
    expect(refClickCode(u("https://sitevault.3pandalabs.com/?ref=ABCD2345"), "3pl_ref=ABCD2345")).toBeNull();
    expect(refClickCode(u("https://sitevault.3pandalabs.com/?ref=ZZZZ9999"), "3pl_ref=ABCD2345")).toBe("ZZZZ9999");
  });
  it("ignores junk and look-alike hosts", () => {
    expect(refCookieToSet(u("https://sitevault.3pandalabs.com/?ref=a%3Cb"), "")).toBeNull();
    expect(refCookieToSet(u("https://evil3pandalabs.com/?ref=ABCD2345"), "")).not.toContain("Domain=");
    expect(refFromCookies("a=1; 3pl_ref=abcd2345")).toBe("ABCD2345");
    expect(refFromCookies("3pl_ref=%E0%A4%A")).toBeNull();
  });
});

describe("worker", () => {
  it("a ?ref= landing on the main site sets the cookie once and counts one click", async () => {
    const first = await call(`${ORIGIN}/?ref=abcd2345`);
    expect(first.headers.get("set-cookie")).toContain("3pl_ref=ABCD2345");
    expect(calls).toEqual([{ url: `${ADV}/referrals/click`, body: { code: "ABCD2345", app: "sitevault" } }]);
    const again = await call(`${ORIGIN}/new?ref=ABCD2345`, { headers: { cookie: "3pl_ref=ABCD2345" } });
    expect(again.headers.get("set-cookie") ?? "").not.toContain("3pl_ref");
    expect(calls.length).toBe(1);
  });

  it("customer sites never get the cookie", async () => {
    const r = await call("https://some-shop.3pandasite.test/?ref=ABCD2345");
    expect(r.headers.get("set-cookie") ?? "").not.toContain("3pl_ref");
    expect(calls.length).toBe(0);
  });

  it("forwards a paid SiteVault invoice for the owner's shared account, once per event", async () => {
    // A site owned by the AdVault-linked account.
    const form = new FormData();
    for (const [k, v] of Object.entries({
      businessName: "Green Lawns", category: "landscaping", phone: "(555) 201-0000", city: "Edison",
      ownerAdvaultUserId: ADV_ID, ownerEmail: "owner@lawns.test",
    })) form.set(k, v);
    const made = await call(`${ORIGIN}/api/internal/sites`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form });
    const { slug } = (await made.json()) as { slug: string };
    calls = [];
    const evt = {
      id: "evt_sv_1",
      type: "invoice.paid",
      data: { object: { id: "in_sv_1", amount_paid: 4900, currency: "usd", payment_intent: "pi_sv_1", parent: { subscription_details: { metadata: { app: "sitevault", slug, plan: "pro" }, subscription: "sub_1" } }, lines: { data: [] } } },
    };
    const body = JSON.stringify(evt);
    const t = Math.floor(Date.now() / 1000);
    const sig = `t=${t},v1=${createHmac("sha256", WHSEC).update(`${t}.${body}`).digest("hex")}`;
    const res = await call(`${ORIGIN}/webhooks/stripe`, { method: "POST", body, headers: { "stripe-signature": sig } });
    expect(res.status).toBe(200);
    const fwd = calls.filter((c) => c.url.endsWith("/internal/sitevault/referral-payments"));
    expect(fwd).toEqual([
      {
        url: `${ADV}/internal/sitevault/referral-payments`,
        body: { userId: ADV_ID, stripeEventId: "evt_sv_1", sourceId: "in_sv_1", amountMinor: 4900, currency: "USD", stripeRefs: ["in_sv_1", "pi_sv_1"] },
      },
    ]);
    // Stripe retries the same event: not forwarded again.
    await call(`${ORIGIN}/webhooks/stripe`, { method: "POST", body, headers: { "stripe-signature": sig } });
    expect(calls.filter((c) => c.url.endsWith("/referral-payments")).length).toBe(1);
  });
});

describe("sign-up and payments", () => {
  it("a sign-up sends the cookie's code to AdVault", async () => {
    await signUpShared(memoryKv() as unknown as KVNamespace, { apiUrl: ADV, token: TOKEN }, "new@shop.test", "a long password", "ABCD2345");
    expect(calls[0]).toEqual({ url: `${ADV}/internal/sitevault/accounts`, body: { email: "new@shop.test", password: "a long password", referralCode: "ABCD2345" } });
  });

  it("counts subscriptions on invoice.paid and one-time payments on checkout, never both", () => {
    expect(referralPaymentFromStripe({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_1", mode: "subscription", payment_status: "paid", amount_total: 4900 } } })).toBeNull();
    expect(referralPaymentFromStripe({ id: "evt_2", type: "checkout.session.completed", data: { object: { id: "cs_2", mode: "payment", payment_status: "paid", amount_total: 1000, currency: "usd", payment_intent: "pi_2" } } })).toEqual({
      stripeEventId: "evt_2", sourceId: "cs_2", amountMinor: 1000, currency: "USD", stripeRefs: ["cs_2", "pi_2"],
    });
    expect(referralPaymentFromStripe({ id: "evt_3", type: "invoice.paid", data: { object: { id: "in_3", amount_paid: 0 } } })).toBeNull();
    expect(referralPaymentFromStripe({ id: "evt_4", type: "customer.subscription.deleted", data: { object: {} } })).toBeNull();
  });
});
