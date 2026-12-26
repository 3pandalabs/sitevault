// India launch UI: in-app plan picker (/plan/<slug>) and self-serve deletion (/delete-account).
// Whole fetch handler, in-memory KV/R2. Flags off = nothing changes.
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { accountForAdvault, saveAccount, startSession } from "../src/accounts.js";
import { deletePlayTokensForSite } from "../src/playBilling.js";
import { planPickerPage, deleteAccountPage } from "../src/indiaUi.js";
import { sha256Hex } from "../src/util.js";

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
      return { keys: [...data.entries()].filter(([k]) => k.startsWith(prefix)).map(([name, e]) => ({ name, metadata: e.metadata })), list_complete: true, cursor: undefined };
    },
  };
}
function memoryR2() {
  const data = new Map<string, string>();
  return {
    data,
    async put(key: string, v: string) {
      data.set(key, v);
    },
    async head() {
      return null;
    },
    async get() {
      return null;
    },
    async list({ prefix = "" }: { prefix?: string } = {}) {
      return { objects: [...data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
  };
}

const ORIGIN = "https://sitevault.test";
const KEY = "owner-edit-key-123";
const APP = { "user-agent": "x", referer: "android-app://com.threepandalabs.sitevault" };
let kv: ReturnType<typeof memoryKv>;
let r2: ReturnType<typeof memoryR2>;
let env: Record<string, unknown>;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`${ORIGIN}${path}`, init) as never, env as never, ctx);

async function seedSite(billing: Record<string, unknown> = {}) {
  const site = {
    slug: "sharma-tailors",
    status: "live",
    businessName: "Sharma Tailors",
    category: "other",
    phone: "98765 43210",
    city: "Pune",
    source: "sitevault",
    photos: ["sites/sharma-tailors/a.jpg"],
    video: null,
    editKeyHash: await sha256Hex(KEY),
    createdAt: "2026-12-01T00:00:00Z",
    billing: { status: "active", plan: "basic", buildPaid: true, paidUntil: new Date(Date.now() + 100 * 86_400_000).toISOString(), renewing: false, credits: 2, ...billing },
  };
  kv.data.set("site:sharma-tailors", { value: JSON.stringify(site), metadata: { status: "live", source: "sitevault" } });
  r2.data.set("sites/sharma-tailors/a.jpg", "x");
  r2.data.set("leads/sharma-tailors/q.jpg", "x");
  return site;
}

beforeEach(() => {
  kv = memoryKv();
  r2 = memoryR2();
  env = { SITES: kv, PHOTOS: r2, PUBLIC_ORIGIN: ORIGIN, SITES_DOMAIN: "3pandasite.test", BILLING: "on", EARLY_ACCESS_UNTIL: "2027-01-31", INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN", PLAY_BILLING: "on" };
});

describe("plan picker (/plan/<slug>)", () => {
  it("in the app (India, flags on): both plans, wired to svPlayBuy, no Stripe", async () => {
    await seedSite();
    const res = await call(`/plan/sharma-tailors?k=${KEY}&source=twa`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("sv_in_basic_1y");
    expect(html).toContain("sv_in_pro_1y");
    expect(html).toContain("₹799");
    expect(html).toContain("₹1,499");
    expect(html).toContain("window.svPlayBuy");
    expect(html).toContain("getDigitalGoodsService");
    expect(html).toContain("does <strong>not</strong> renew");
    expect(html).toContain("Google Play");
    expect(html).toContain("Current plan");
    expect(html).toContain("Paid until");
    expect(html).not.toMatch(/stripe\.com|api\/billing\/(checkout|portal)/i);
    expect(res.headers.get("content-security-policy")).toMatch(/script-src [^;]*'nonce-/);
  });

  it("a normal browser gets the calm note and NO buy button or script", async () => {
    await seedSite();
    const html = await (await call(`/plan/sharma-tailors?k=${KEY}`)).text();
    expect(html).toContain("data-subscribe-in-app");
    expect(html).toContain("open the SiteVault app");
    expect(html).not.toContain("data-product");
    expect(html).not.toContain("svPlayBuy");
    expect(html).not.toContain("sv_in_basic_1y");
  });

  it("shows the 14-day grace state", async () => {
    await seedSite({ paidUntil: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    const html = await (await call(`/plan/sharma-tailors?k=${KEY}&source=twa`)).text();
    expect(html).toContain("stays online for 14 days");
  });

  it("is 404 with PLAY_BILLING off, outside India, or INDIA_MODE off", async () => {
    await seedSite();
    for (const patch of [{ PLAY_BILLING: "off" }, { INDIA_COUNTRY_OVERRIDE: "US" }, { INDIA_MODE: "off" }, { BILLING: "off" }]) {
      env = { ...env, ...patch };
      expect((await call(`/plan/sharma-tailors?k=${KEY}&source=twa`)).status).toBe(404);
    }
  });

  it("needs the owner: wrong key is 403, no key redirects to login", async () => {
    await seedSite();
    expect((await call(`/plan/sharma-tailors?k=nope&source=twa`)).status).toBe(403);
    expect((await call(`/plan/sharma-tailors?source=twa`)).status).toBe(302);
  });

  it("the edit page links to the picker instead of Stripe buttons (India + Play only)", async () => {
    await seedSite({ status: "active", paidUntil: new Date(Date.now() + 10 * 86_400_000).toISOString() });
    const html = await (await call(`/edit/sharma-tailors?k=${KEY}`)).text();
    expect(html).toContain(`href="/plan/sharma-tailors?k=${KEY}"`);
    expect(html).not.toContain('action="/api/billing/checkout"');
    env = { ...env, PLAY_BILLING: "off" };
    const us = await (await call(`/edit/sharma-tailors?k=${KEY}`)).text();
    expect(us).not.toContain("/plan/sharma-tailors");
    expect(us).toContain('action="/api/billing/checkout"');
  });

  it("pure page: key/slug are escaped", () => {
    const h = planPickerPage({ slug: "a", key: '"><script>', businessName: "<b>x</b>", state: "live", billing: { status: "active", plan: "basic", buildPaid: true, paidUntil: null, renewing: false, credits: 0 }, paidUntil: null, inApp: true, nonce: "n" });
    expect(h).not.toContain('"><script>');
    expect(h).not.toContain("<b>x</b>");
  });
});

describe("delete my site and data (/delete-account)", () => {
  const post = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    call("/delete-account", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(fields).toString() });

  it("public page explains the process (Play data-safety URL)", async () => {
    const res = await call("/delete-account");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Delete my SiteVault site and data");
    expect(html).toContain("not refunded");
    expect(html).toContain("3pandas@3pandalabs.com");
  });

  it("is 404 for a non-India request with Play billing off (nothing changes)", async () => {
    env = { ...env, INDIA_MODE: "off", PLAY_BILLING: "off" };
    expect((await call("/delete-account")).status).toBe(404);
    expect((await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma-tailors" })).status).toBe(404);
  });

  it("deletes with the edit key + typed slug: record, files, leads, address, Play tokens", async () => {
    await seedSite();
    kv.data.set("play:tok:aaa", { value: JSON.stringify({ slug: "sharma-tailors" }), metadata: { slug: "sharma-tailors" } });
    kv.data.set("play:tok:bbb", { value: JSON.stringify({ slug: "other" }), metadata: { slug: "other" } });
    kv.data.set("play:tok:old", { value: JSON.stringify({ slug: "sharma-tailors" }) }); // no metadata: falls back to the record
    const res = await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma-tailors" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("not refunded");
    expect(kv.data.has("site:sharma-tailors")).toBe(false);
    expect(r2.data.size).toBe(0);
    expect(kv.data.has("play:tok:aaa")).toBe(false);
    expect(kv.data.has("play:tok:old")).toBe(false);
    expect(kv.data.has("play:tok:bbb")).toBe(true);
  });

  it("refuses without the owner credential, and never deletes", async () => {
    await seedSite();
    expect((await post({ slug: "sharma-tailors", key: "wrong", confirm: "sharma-tailors" })).status).toBe(403);
    expect((await post({ slug: "sharma-tailors", confirm: "sharma-tailors" })).status).toBe(403);
    expect(kv.data.has("site:sharma-tailors")).toBe(true);
  });

  it("rate-limits failed attempts (5/hour per address and per site), without blocking the owner's first try", async () => {
    await seedSite();
    for (let i = 0; i < 5; i++) expect((await post({ slug: "sharma-tailors", key: `wrong${i}`, confirm: "sharma-tailors" }, { "cf-connecting-ip": `9.9.9.${i}` })).status).toBe(403);
    // 6th try, even from a fresh IP and with the right key: the per-site limit holds
    expect((await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma-tailors" }, { "cf-connecting-ip": "1.2.3.4" })).status).toBe(429);
    expect(kv.data.has("site:sharma-tailors")).toBe(true);
    // per-IP: another site name from the same IP
    for (let i = 0; i < 5; i++) await post({ slug: `nope-${i}`, key: "x", confirm: "x" }, { "cf-connecting-ip": "7.7.7.7" });
    expect((await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma-tailors" }, { "cf-connecting-ip": "7.7.7.7" })).status).toBe(429);
  });

  it("deleting leaves a tombstone so the backup job purges the photo copies", async () => {
    await seedSite();
    expect((await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma-tailors" })).status).toBe(200);
    expect(kv.data.has("deleted:sharma-tailors")).toBe(true);
  });

  it("refuses when the typed address doesn't match", async () => {
    await seedSite();
    const res = await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma" });
    expect(res.status).toBe(400);
    expect(kv.data.has("site:sharma-tailors")).toBe(true);
  });

  it("refuses a site with a renewing Stripe subscription", async () => {
    await seedSite({ subscriptionId: "sub_1", renewing: true });
    expect((await post({ slug: "sharma-tailors", key: KEY, confirm: "sharma-tailors" })).status).toBe(409);
    expect(kv.data.has("site:sharma-tailors")).toBe(true);
  });

  it("a signed-in owner can delete without the key (same-origin only)", async () => {
    const site = await seedSite();
    const account = await accountForAdvault(kv as unknown as KVNamespace, { advaultUserId: "11111111-2222-3333-4444-555555555555", email: "o@example.com" });
    kv.data.set("site:sharma-tailors", { value: JSON.stringify({ ...site, ownerId: account.id }), metadata: {} });
    const cookie = `sv_session=${await startSession(kv as unknown as KVNamespace, account.id)}`;
    expect((await post({ slug: "sharma-tailors", confirm: "sharma-tailors" }, { cookie })).status).toBe(403); // no Origin
    expect(kv.data.has("site:sharma-tailors")).toBe(true);
    expect((await post({ slug: "sharma-tailors", confirm: "sharma-tailors" }, { cookie, origin: ORIGIN })).status).toBe(200);
    expect(kv.data.has("site:sharma-tailors")).toBe(false);
  });

  it("/account shows the in-app delete link for India only", async () => {
    const site = await seedSite();
    const account = await accountForAdvault(kv as unknown as KVNamespace, { advaultUserId: "11111111-2222-3333-4444-555555555555", email: "o@example.com" });
    kv.data.set("site:sharma-tailors", { value: JSON.stringify({ ...site, ownerId: account.id }), metadata: {} });
    await saveAccount(kv as unknown as KVNamespace, { ...account, sites: ["sharma-tailors"] });
    const cookie = `sv_session=${await startSession(kv as unknown as KVNamespace, account.id)}`;
    expect(await (await call("/account", { headers: { cookie } })).text()).toContain("/delete-account?slug=sharma-tailors");
    env = { ...env, INDIA_COUNTRY_OVERRIDE: "US" };
    expect(await (await call("/account", { headers: { cookie } })).text()).not.toContain("/delete-account");
  });

  it("page escapes input", () => {
    expect(deleteAccountPage({ slug: '"><img>', key: '"><x>' })).not.toContain('"><img>');
  });
});

describe("deletePlayTokensForSite", () => {
  it("counts what it removed", async () => {
    const k = memoryKv();
    k.data.set("play:tok:1", { value: "{}", metadata: { slug: "a" } });
    k.data.set("play:tok:2", { value: "{}", metadata: { slug: "b" } });
    expect(await deletePlayTokensForSite({ SITES: k as never }, "a")).toBe(1);
    expect([...k.data.keys()]).toEqual(["play:tok:2"]);
  });
});
