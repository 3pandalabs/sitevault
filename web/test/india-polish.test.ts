// India polish: FAQ/helper answers, builder hours + phone examples. Flags off / non-India = unchanged.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { helpTopics } from "../src/help.js";
import { builderPage } from "../src/pages.js";
import { billingConfig } from "../src/billing.js";
import { HOURS_EXAMPLE_IN, PHONE_EXAMPLE_IN } from "../src/site.js";

const ORIGIN = "https://sitevault.test";
const ctx = () => ({ waitUntil() {}, passThroughOnException() {} }) as unknown as ExecutionContext;
const kv = { async get() { return null; }, async put() {}, async delete() {}, async list() { return { keys: [], list_complete: true }; } };
const base = { SITES: kv, PHOTOS: {}, PUBLIC_ORIGIN: ORIGIN, SITES_DOMAIN: "3pandasite.test", BILLING: "on" };
const get = async (env: Record<string, unknown>, path: string) => (await worker.fetch(new Request(`${ORIGIN}${path}`) as never, env as never, ctx())).text();
const strip = (h: string) => h.replace(/nonce="[^"]*"/g, "");
const IN = { ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" };
const NOW = new Date("2026-12-26T00:00:00Z");
const cfg = billingConfig({ BILLING: "on" } as never);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("help topics", () => {
  it("non-India topics are untouched whatever playOn says", () => {
    expect(helpTopics(cfg, NOW, false, true)).toEqual(helpTopics(cfg, NOW));
    expect(helpTopics(cfg, NOW)).toEqual(helpTopics(cfg, NOW, false));
  });
  it("India: no AdVault anywhere in any answer, question or link", () => {
    for (const play of [false, true]) {
      const text = JSON.stringify(helpTopics(cfg, NOW, true, play));
      expect(text).not.toMatch(/advault/i);
    }
  });
  it("India + Play: price in INR via Google Play, no dollars; Play off keeps the existing price", () => {
    const p = helpTopics(cfg, NOW, true, true).find((t) => t.id === "price")!;
    expect(p.a).toContain("₹799");
    expect(p.a).toContain("₹1,499");
    expect(p.a).not.toContain("$");
    expect(helpTopics(cfg, NOW, true, false).find((t) => t.id === "price")).toEqual(helpTopics(cfg, NOW).find((t) => t.id === "price"));
  });
  it("India: delete answer points to /delete-account", () => {
    const d = helpTopics(cfg, NOW, true, false).find((t) => t.id === "delete")!;
    expect(d.links?.some((l) => l.href === "/delete-account")).toBe(true);
  });
  it("worker: /faq and /api/help are India-aware, US unchanged", async () => {
    const faqIn = await get({ ...IN, PLAY_BILLING: "on" }, "/faq");
    expect(faqIn).toContain("₹799");
    const off = strip(await get(base, "/faq"));
    expect(strip(await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "US", PLAY_BILLING: "on" }, "/faq"))).toBe(off);
    const res = await worker.fetch(new Request(`${ORIGIN}/api/help`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "login" }) }) as never, { ...IN } as never, ctx());
    expect(await res.text()).not.toMatch(/advault/i);
  });
});

describe("builder hours + phone examples", () => {
  const mode = { kind: "new" as const };
  const html = builderPage(mode, "n");
  it("default (and region unset) is the US page, unchanged", () => {
    expect(builderPage({ ...mode, region: undefined }, "n")).toBe(html);
    expect(html).toContain('placeholder="(201) 555-0100"');
    expect(html).toContain("Mon-Fri 8am-6pm");
    expect(html).not.toContain(PHONE_EXAMPLE_IN);
    expect(sha(html)).toBe(sha(builderPage(mode, "n")));
  });
  it("region IN shows the Indian examples", () => {
    const h = builderPage({ ...mode, region: "IN" }, "n");
    expect(h).toContain(`placeholder="${PHONE_EXAMPLE_IN}"`);
    expect(h).toContain("Mon-Sat 10am-8pm&#10;Sun closed");
    expect(h).toContain(JSON.stringify(HOURS_EXAMPLE_IN)); // prefill when empty
    expect(h).toContain(`like ${PHONE_EXAMPLE_IN}.`);
    expect(h).not.toContain("(201) 555-0100");
    expect(h).not.toContain("Mon-Fri 9:00");
  });
  it("worker: /new for India vs US", async () => {
    const hin = await get(IN, "/new");
    expect(hin).toContain(PHONE_EXAMPLE_IN);
    const off = strip(await get(base, "/new"));
    expect(strip(await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "US" }, "/new"))).toBe(off);
    expect(off).toContain("(201) 555-0100");
  });
});
