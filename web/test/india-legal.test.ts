// India legal addendum on /privacy and /terms: India only, flags off = unchanged.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { privacyPage, termsPage } from "../src/pages.js";
import { INDIA_CONTACT, indiaPrivacyAddendum, indiaTermsAddendum } from "../src/india-legal.js";

const ORIGIN = "https://sitevault.test";
const ctx = () => ({ waitUntil() {}, passThroughOnException() {} }) as unknown as ExecutionContext;
const kv = { async get() { return null; }, async put() {}, async delete() {}, async list() { return { keys: [], list_complete: true }; } };
const base = { SITES: kv, PHOTOS: {}, PUBLIC_ORIGIN: ORIGIN, SITES_DOMAIN: "3pandasite.test", BILLING: "on" };
const get = async (env: Record<string, unknown>, path: string) =>
  (await worker.fetch(new Request(`${ORIGIN}${path}`) as never, env as never, ctx())).text();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("non-India pages are byte-identical to before this change", () => {
  // Hashes taken from the origin/main versions of privacyPage() and termsPage().
  it("default render", () => {
    expect(sha(privacyPage())).toBe("5a343fd0d3218fdb2d9e542bda83969d952d50fc887011052284de17a4e9c58d");
    expect(sha(termsPage())).toBe("37742be23b4f7fd29f1c2b4a047fa708c73ce3e430783550d95cc12791b7efc6");
    expect(privacyPage({ india: false })).toBe(privacyPage());
    expect(termsPage({ india: false })).toBe(termsPage());
  });
  it("worker: flag off, flag on + US, and flag off + IN override all serve the same page", async () => {
    for (const p of ["/privacy", "/terms"]) {
      const off = await get(base, p);
      expect(off).not.toContain("india-grievance");
      const strip = (h: string) => h.replace(/nonce="[^"]*"/g, "");
      expect(strip(await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "US" }, p))).toBe(strip(off));
      expect(strip(await get({ ...base, INDIA_COUNTRY_OVERRIDE: "IN" }, p))).toBe(strip(off));
    }
  });
});

describe("India pages", () => {
  const env = { ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" };
  it("/privacy has the DPDP notice, rights, grievance contact and delete-account link", async () => {
    const h = await get(env, "/privacy");
    expect(h).toContain("Digital Personal Data Protection Act, 2023");
    expect(h).toContain("india-grievance");
    expect(h).toMatch(/access/i);
    expect(h).toMatch(/erase/i);
    expect(h).toContain('href="/delete-account"');
    expect(h).toContain(INDIA_CONTACT);
    expect(h).toContain("What we store"); // original text still there
  });
  it("/terms has Google Play payment, IT Rules, governing law and report-a-site", async () => {
    const h = await get(env, "/terms");
    expect(h).toContain("Google Play");
    expect(h).toContain("GST");
    expect(h).toContain("does not renew automatically");
    expect(h).toContain("IT Rules, 2021");
    expect(h).toContain("laws of New Jersey");
    expect(h).toMatch(/consumer under the laws of India/);
    expect(h).toContain("mailto:3pandas@3pandalabs.com?subject=");
    expect(h).toContain('href="/delete-account"');
  });
  it("a visible Report a site link appears in the footer on India pages only", async () => {
    expect(await get(env, "/privacy")).toContain("Report a site</a>");
    expect(await get(base, "/privacy")).not.toContain("Report a site</a>");
  });
});

describe("addendum text hygiene", () => {
  const text = indiaPrivacyAddendum() + indiaTermsAddendum();
  it("only the public email, no personal names, no street address, no phone", () => {
    const emails = text.match(/[\w.+-]+@[\w.-]+\.\w+/g) ?? [];
    expect(new Set(emails)).toEqual(new Set([INDIA_CONTACT]));
    expect(text).not.toMatch(/Anil|Prachi|Bhatnagar/i);
    expect(text).not.toMatch(/\d+\s+\w+\s+(street|st\.|road|rd\.|avenue|ave\.|lane|suite|floor|po box|p\.o\.)/i);
    expect(text).not.toMatch(/\+?\d[\d\s()-]{8,}\d/);
  });
  it("makes no AdVault or Stripe-checkout promise to Indian users", () => {
    expect(text).not.toMatch(/advault/i);
  });
});
