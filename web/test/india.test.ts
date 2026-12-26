// India launch groundwork (docs/india-play-billing-plan.md): phone, time zone,
// slug, region flag and hiding AdVault. All of it is off unless INDIA_MODE=on,
// and US behaviour must be identical either way.
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { advOnly, isIndia, stripAdvault } from "../src/region.js";
import { asciiSlug, phoneIdentity, slugify, smsHref, telHref } from "../src/util.js";
import { HOURS_EXAMPLE_IN, parseContent, phoneExample } from "../src/site.js";
import { defaultBooking, parseLeadSettings, timezoneChoices, timezoneFor, zonedToUtc } from "../src/leads.js";
import { helpTopics } from "../src/help.js";
import { billingSection, homePage, authPage } from "../src/pages.js";
import { planPrices, type BillingConfig } from "../src/billing.js";
import { suggestAddresses } from "../src/address.js";

const ORIGIN = "https://sitevault.test";

describe("phone: telHref / smsHref", () => {
  it("US behaviour is unchanged (no region)", () => {
    expect(telHref("(201) 555-0100")).toBe("tel:+12015550100");
    expect(telHref("1 201 555 0100")).toBe("tel:+12015550100");
    expect(telHref("+44 20 7946 0958")).toBe("tel:+442079460958");
    expect(telHref("555-0100")).toBe("tel:5550100");
    expect(smsHref("(201) 555-0100")).toBe("sms:+12015550100");
  });
  it("an Indian 10-digit mobile gets +91, not +1, when the region is IN", () => {
    expect(telHref("98765 43210", "IN")).toBe("tel:+919876543210");
    expect(telHref("098765 43210", "IN")).toBe("tel:+919876543210");
    expect(telHref("91 98765 43210", "IN")).toBe("tel:+919876543210");
    expect(telHref("+91 98765 43210", "IN")).toBe("tel:+919876543210");
    expect(telHref("0091 98765 43210", "IN")).toBe("tel:+919876543210");
    expect(smsHref("98765-43210", "IN")).toBe("sms:+919876543210");
  });
  it("region IN leaves non-mobile shapes as typed (landline with STD code, short numbers)", () => {
    expect(telHref("011 2345 6789", "IN")).toBe("tel:01123456789");
    expect(telHref("+1 201 555 0100", "IN")).toBe("tel:+12015550100");
  });
  it("without region a 10-digit number still dials +1 (US default)", () => {
    expect(telHref("98765 43210")).toBe("tel:+19876543210");
  });
});

describe("phone: phoneIdentity", () => {
  it("US results unchanged", () => {
    expect(phoneIdentity("(201) 555-0100")).toBe("2015550100");
    expect(phoneIdentity("+1 201 555 0100")).toBe("2015550100");
    expect(phoneIdentity("+91 98765 43210")).toBe("919876543210");
  });
  it("IN: +91, 91, leading 0 and bare 10 digits are one identity", () => {
    for (const p of ["+91 98765 43210", "098765 43210", "98765 43210", "91-98765-43210", "0091 98765 43210"]) {
      expect(phoneIdentity(p, "IN")).toBe("9876543210");
    }
  });
  it("IN: a number starting 1 is not eaten as a US 1 prefix unless it is the US shape", () => {
    expect(phoneIdentity("1 201 555 0100", "IN")).toBe("2015550100");
  });
});

describe("phone validation hint", () => {
  const base = { businessName: "Sharma Tailors", category: "other", phone: "x", city: "Pune" };
  it("US message unchanged", () => {
    const r = parseContent({ ...base });
    expect(r.ok === false && r.errors.phone).toBe("Enter a phone number, like (201) 555-0100.");
    expect(phoneExample()).toBe("(201) 555-0100");
  });
  it("IN message uses an Indian example, and +91 numbers are accepted", () => {
    const bad = parseContent({ ...base }, "IN");
    expect(bad.ok === false && bad.errors.phone).toBe("Enter a phone number, like +91 98765 43210.");
    const good = parseContent({ ...base, phone: "+91 98765 43210" }, "IN");
    expect(good.ok).toBe(true);
    const bare = parseContent({ ...base, phone: "98765 43210" }, "IN");
    expect(bare.ok).toBe(true);
  });
  it("location phone hint is region aware", () => {
    const f = { ...base, phone: "98765 43210", locations: "Branch | Pune | nope" };
    const us = parseContent(f);
    expect(us.ok === false && us.errors.locations).toBe("Give each location a valid phone, like (201) 555-0100.");
    const inn = parseContent(f, "IN");
    expect(inn.ok === false && inn.errors.locations).toBe("Give each location a valid phone, like +91 98765 43210.");
  });
  it("has an India hours example", () => {
    expect(HOURS_EXAMPLE_IN).toContain("Mon-Sat");
  });
});

describe("time zones: Asia/Kolkata", () => {
  it("an Indian site defaults to IST; a US site is unchanged", () => {
    expect(timezoneFor({ city: "Pune", address: null, country: "IN" })).toBe("Asia/Kolkata");
    expect(timezoneFor({ city: "Austin, TX", address: null })).toBe("America/Chicago");
    expect(timezoneFor({ city: "Pune", address: null })).toBe("America/New_York");
    expect(defaultBooking({ city: "Pune", address: null, country: "IN" }).timezone).toBe("Asia/Kolkata");
  });
  it("IST is an allowed zone when saving booking settings (and a made-up zone still falls back)", () => {
    const f = { bookingOn: "yes", svcName0: "Cut", svcMin0: "30", day1: "yes", day1s0: "10:00", day1e0: "18:00", leadHours: "2", daysAhead: "14" };
    const r = parseLeadSettings({ ...f, timezone: "Asia/Kolkata" });
    expect(r.ok && r.booking.timezone).toBe("Asia/Kolkata");
    const bad = parseLeadSettings({ ...f, timezone: "Asia/Nowhere" });
    expect(bad.ok && bad.booking.timezone).toBe("America/New_York");
  });
  it("converts IST local time to UTC with the +5:30 offset", () => {
    expect(zonedToUtc("Asia/Kolkata", 2026, 12, 25, 10 * 60)?.toISOString()).toBe("2026-12-25T04:30:00.000Z");
  });
  it("the zone picker shows IST only for Indian sites", () => {
    expect(timezoneChoices({}).map((z) => z.id)).not.toContain("Asia/Kolkata");
    expect(timezoneChoices({ country: "IN" }).map((z) => z.id)).toContain("Asia/Kolkata");
    expect(timezoneChoices({}, "Asia/Kolkata").map((z) => z.id)).toContain("Asia/Kolkata");
  });
});

describe("slugify", () => {
  it("Latin names are unchanged", () => {
    expect(slugify("Bella's Hair & Nails", "Secaucus")).toBe("bellas-hair-nails-secaucus");
    expect(slugify("")).toBe("");
    expect(slugify("!!! ???")).toBe("");
  });
  it("a Hindi-only name gets a stable shop-<id> slug, never empty", () => {
    const s = slugify("शर्मा टेलर्स");
    expect(s).toMatch(/^shop-[a-z0-9]{6}$/);
    expect(slugify("शर्मा टेलर्स")).toBe(s);
    expect(slugify("गुप्ता किराना")).not.toBe(s);
  });
  it("a mixed name keeps its Latin part", () => {
    expect(slugify("शर्मा Tailors")).toBe("tailors");
  });
  it("asciiSlug stays empty for Devanagari (used for the town part)", () => {
    expect(asciiSlug("पुणे")).toBe("");
  });
  it("address suggestions for a Hindi shop exist and don't glue the Hindi town on", () => {
    const out = suggestAddresses("शर्मा टेलर्स", "other", "पुणे");
    expect(out.length).toBeGreaterThan(0);
    expect(out[0]).toMatch(/^shop-/);
    expect(out.every((s) => !/^shop-[a-z0-9]{6}-shop-/.test(s))).toBe(true);
  });
});

describe("isIndia (server-side region flag)", () => {
  const withCountry = (c: string) => Object.assign(new Request(ORIGIN), { cf: { country: c } });
  it("is OFF by default, even for a request from India", () => {
    expect(isIndia(withCountry("IN"), {})).toBe(false);
    expect(isIndia(withCountry("IN"), { INDIA_MODE: "off" })).toBe(false);
    expect(isIndia(withCountry("IN"), { INDIA_MODE: "ON" })).toBe(false);
  });
  it("INDIA_MODE=on uses Cloudflare's country", () => {
    expect(isIndia(withCountry("IN"), { INDIA_MODE: "on" })).toBe(true);
    expect(isIndia(withCountry("US"), { INDIA_MODE: "on" })).toBe(false);
    expect(isIndia(new Request(ORIGIN), { INDIA_MODE: "on" })).toBe(false);
  });
  it("the override wins when on, and does nothing when off", () => {
    expect(isIndia(new Request(ORIGIN), { INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "in" })).toBe(true);
    expect(isIndia(withCountry("IN"), { INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "US" })).toBe(false);
    expect(isIndia(new Request(ORIGIN), { INDIA_COUNTRY_OVERRIDE: "IN" })).toBe(false);
  });
  it("a request header cannot switch it on", () => {
    const r = new Request(ORIGIN, { headers: { "cf-ipcountry": "IN", "x-india-mode": "on" } });
    expect(isIndia(r, { INDIA_MODE: "on" })).toBe(false);
  });
});

describe("stripAdvault", () => {
  it("removes marked blocks and backstops AdVault links", () => {
    expect(stripAdvault(`<p>a</p>${advOnly("<b>x</b>")}<p>b</p>`)).toBe("<p>a</p><p>b</p>");
    expect(stripAdvault(`<a class="x" href="/go/advault?to=/dashboard">Video ads</a><a href="https://advault.3pandalabs.com/y">AdVault</a><a href="/new">ok</a>`)).toBe(`<a href="/new">ok</a>`);
  });
  it("advOnly is inert (HTML comments) when not stripped", () => {
    expect(advOnly("hi")).toBe("<!--sv-adv-->hi<!--/sv-adv-->");
    expect(advOnly("")).toBe("");
  });
});

describe("help topics", () => {
  const cfg: BillingConfig = { on: true, earlyAccessUntil: "2027-01-31" };
  it("US keeps every topic; India drops the AdVault and credits ones", () => {
    const us = helpTopics(cfg, new Date("2026-12-25")).map((t) => t.id);
    const inn = helpTopics(cfg, new Date("2026-12-25"), true).map((t) => t.id);
    for (const id of ["offer", "advault", "ads"]) {
      expect(us).toContain(id);
      expect(inn).not.toContain(id);
    }
    expect(inn.length).toBe(us.length - 3);
  });
});

// ---- Worker level --------------------------------------------------------

function memoryKv() {
  const data = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const v = data.get(key);
      return v === undefined ? null : type === "json" ? JSON.parse(v) : v;
    },
    async put(key: string, value: string) {
      data.set(key, value);
    },
    async delete(key: string) {
      data.delete(key);
    },
    async list({ prefix = "" }: { prefix?: string } = {}) {
      return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true, cursor: undefined };
    },
  };
}
const ctx = () => ({ waitUntil() {}, passThroughOnException() {} }) as unknown as ExecutionContext;
let base: Record<string, unknown>;
const get = (env: Record<string, unknown>, path: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`${ORIGIN}${path}`, { headers }) as never, env as never, ctx());
/** Page text with the per-request nonce and CSS comments (not user-visible) removed. */
const norm = (h: string) => h.replace(/nonce="[^"]*"/g, 'nonce="n"').replace(/\/\*[\s\S]*?\*\//g, "");

beforeEach(() => {
  base = { SITES: memoryKv(), PHOTOS: {}, PUBLIC_ORIGIN: ORIGIN, SITES_DOMAIN: "3pandasite.test", BILLING: "on" };
});

const PAGES = ["/", "/login", "/signup", "/new", "/faq", "/privacy", "/terms", "/contact"];

describe("worker: AdVault hidden for India only", () => {
  it("INDIA_MODE off: pages are exactly as before (AdVault still there)", async () => {
    const home = norm(await (await get(base, "/")).text());
    expect(home).toContain("advault.3pandalabs.com");
    expect(home).toContain("Make a YouTube ad");
    const off = norm(await (await get({ ...base, INDIA_COUNTRY_OVERRIDE: "IN" }, "/")).text());
    expect(off).toBe(home);
  });
  it("INDIA_MODE on but a US visitor: identical to off", async () => {
    for (const p of PAGES) {
      const off = norm(await (await get(base, p)).text());
      const on = norm(await (await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "US" }, p)).text());
      expect(on, p).toBe(off);
    }
  });
  it("INDIA_MODE on, visitor in India: no AdVault surface on the public pages the plan lists", async () => {
    const env = { ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" };
    for (const p of ["/", "/login", "/signup", "/new", "/faq"]) {
      const res = await get(env, p);
      expect(res.status, p).toBe(200);
      const h = norm(await res.text());
      expect(h, p).not.toMatch(/advault|ad vault/i);
      expect(h, p).not.toMatch(/\/go\/advault|offer credits|credit/i);
      expect(h, p).not.toContain("<!--sv-adv-->");
    }
  });
  it("India: the home page still has the SiteVault plans and a way to build", async () => {
    const h = await (await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" }, "/")).text();
    expect(h).toContain("Basic");
    expect(h).toContain("Pro");
    expect(h).toContain('href="/login"');
    expect(h).toContain("Google, YouTube, Facebook, Instagram, WhatsApp");
  });
  it("India: /go/advault is not available; elsewhere it still redirects", async () => {
    const inn = await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" }, "/go/advault?to=/dashboard");
    expect(inn.status).toBe(404);
    const us = await get(base, "/go/advault?to=/dashboard");
    expect(us.status).toBeGreaterThanOrEqual(300);
    expect(us.status).toBeLessThan(400);
  });
  it("India: a ?ref= link sets no AdVault referral cookie; elsewhere it does", async () => {
    const inn = await get({ ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" }, "/?ref=abc123");
    expect(inn.headers.get("set-cookie") ?? "").not.toContain("3pl_ref");
    const us = await get(base, "/?ref=abc123");
    expect(us.headers.get("set-cookie") ?? "").toContain("3pl_ref");
  });
  it("India: a customer-site host is untouched (only the main host is filtered)", async () => {
    const res = await worker.fetch(new Request("https://nobody.3pandasite.test/") as never, { ...base, INDIA_MODE: "on", INDIA_COUNTRY_OVERRIDE: "IN" } as never, ctx());
    expect(res.status).toBeLessThan(500);
  });
});

describe("page builders: every AdVault block is marked (so India can drop it)", () => {
  it("home / auth pages: removing the markers leaves no AdVault text", () => {
    for (const html of [homePage(true, null, false, true), authPage("login"), authPage("signup")]) {
      expect(stripAdvault(html).replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/advault/i);
    }
  });
  it("billing section: credits, AdVault finish/included copy and the credit pack are marked", () => {
    const b = { status: "active" as const, plan: "basic" as const, buildPaid: true, paidUntil: new Date(Date.now() + 5 * 86_400_000).toISOString(), renewing: false, credits: 2, customerId: "cus_1" };
    const html = billingSection("s", "k", { state: "live", billing: b, source: "web", prices: planPrices("web"), paidUntil: new Date(b.paidUntil), justPaid: false });
    expect(html).toMatch(/offer credits/i);
    const inn = stripAdvault(html);
    expect(inn).not.toMatch(/offer credit|credits/i);
    expect(inn).toContain("Upgrade to Pro");
  });
});
