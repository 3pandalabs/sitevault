// Customer social links (Facebook / Instagram): parser, footer render, and the
// create / edit / internal create / preview routes (all share parseContent).
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { CATEGORIES, parseContent, parseSocialLink, type Site } from "../src/site.js";
import { renderSite } from "../src/render.js";
import { themeFor } from "../src/templates.js";

const fb = (s: string) => parseSocialLink("facebook", s);
const ig = (s: string) => parseSocialLink("instagram", s);
const urlOf = (r: ReturnType<typeof fb>) => (r.ok ? r.url : `ERR:${r.error}`);

describe("parseSocialLink", () => {
  it("empty means none", () => {
    expect(fb("")).toEqual({ ok: true, url: null });
    expect(ig("   ")).toEqual({ ok: true, url: null });
    expect(parseSocialLink("facebook", undefined)).toEqual({ ok: true, url: null });
  });

  it("accepts a bare handle or page name", () => {
    expect(urlOf(fb("joespizza"))).toBe("https://www.facebook.com/joespizza");
    expect(urlOf(fb("john.smith"))).toBe("https://www.facebook.com/john.smith");
    expect(urlOf(fb("pages/Joes-Pizza/123456"))).toBe("https://www.facebook.com/pages/Joes-Pizza/123456");
    expect(urlOf(ig("joespizza"))).toBe("https://www.instagram.com/joespizza/");
    expect(urlOf(ig("@joe.s_pizza"))).toBe("https://www.instagram.com/joe.s_pizza/");
  });

  it("accepts full addresses on the allowed hosts, normalising to www", () => {
    for (const host of ["facebook.com", "www.facebook.com", "m.facebook.com", "fb.com", "WWW.Facebook.com"]) {
      expect(urlOf(fb(`https://${host}/joespizza`))).toBe("https://www.facebook.com/joespizza");
    }
    expect(urlOf(fb("facebook.com/joespizza/"))).toBe("https://www.facebook.com/joespizza");
    expect(urlOf(ig("https://instagram.com/joespizza"))).toBe("https://www.instagram.com/joespizza/");
    expect(urlOf(ig("https://www.instagram.com/joespizza/"))).toBe("https://www.instagram.com/joespizza/");
    expect(urlOf(ig("instagram.com/joespizza"))).toBe("https://www.instagram.com/joespizza/");
  });

  it("upgrades http to https", () => {
    expect(urlOf(fb("http://www.facebook.com/joespizza"))).toBe("https://www.facebook.com/joespizza");
    expect(urlOf(ig("http://instagram.com/joespizza"))).toBe("https://www.instagram.com/joespizza/");
  });

  it("strips query and fragment", () => {
    expect(urlOf(fb("https://facebook.com/joespizza?ref=share&utm_source=x#top"))).toBe("https://www.facebook.com/joespizza");
    expect(urlOf(ig("https://instagram.com/joespizza/?igsh=abc#x"))).toBe("https://www.instagram.com/joespizza/");
    // The one query that names the page: a numeric profile id.
    expect(urlOf(fb("https://www.facebook.com/profile.php?id=100012345&ref=x"))).toBe("https://www.facebook.com/profile.php?id=100012345");
    expect(fb("https://www.facebook.com/profile.php?id=abc").ok).toBe(false);
  });

  it("rejects other hosts, look-alikes and the other service", () => {
    for (const bad of ["https://evil.com/joespizza", "https://facebook.com.evil.com/x", "https://notfacebook.com/x", "https://instagram.com/x", "https://twitter.com/x", "evil.com/joes"]) {
      expect(fb(bad).ok, bad).toBe(false);
    }
    expect(ig("https://facebook.com/x").ok).toBe(false);
    expect(ig("https://m.instagram.com/x").ok).toBe(false);
    expect(ig("https://fb.com/x").ok).toBe(false);
  });

  it("rejects javascript:, data:, other schemes, userinfo, ports and odd syntax", () => {
    for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "mailto:a@b.com", "ftp://facebook.com/x", "//facebook.com/x", "https://user@facebook.com/x", "https://user:pw@facebook.com/x", "https://facebook.com:8080/x", "https://facebook.com@evil.com/x", "https://facebook.com/<script>", "https://facebook.com/a b", 'x"onmouseover="y', "https://facebook.com/../x", "https://facebook.com/"]) {
      expect(fb(bad).ok, bad).toBe(false);
      expect(ig(bad).ok, bad).toBe(false);
    }
  });

  it("a bare host name has no page to link to", () => {
    expect(fb("facebook.com").ok).toBe(false);
    expect(ig("instagram.com").ok).toBe(false);
  });

  it("rejects links that act instead of naming a page, and Instagram posts", () => {
    expect(fb("https://facebook.com/sharer/sharer.php?u=http://evil.test").ok).toBe(false);
    expect(fb("https://facebook.com/login").ok).toBe(false);
    expect(ig("https://instagram.com/p/ABC123/").ok).toBe(false);
    expect(ig("https://instagram.com/joespizza/followers").ok).toBe(false);
    expect(ig("a".repeat(31)).ok).toBe(false);
  });

  it("limits length to 200 characters", () => {
    expect(fb(`https://facebook.com/${"a".repeat(150)}`).ok).toBe(true);
    const long = fb(`https://facebook.com/${"a".repeat(200)}`);
    expect(long.ok).toBe(false);
    expect(fb("a".repeat(201)).ok).toBe(false);
  });

  it("errors are plain English", () => {
    const r = fb("https://evil.com/x");
    expect(r.ok ? "" : r.error).toBe("Enter your Facebook page address, like facebook.com/yourbusiness, or just the page name.");
  });
});

describe("parseContent social fields", () => {
  const base = { businessName: "Green Yards", category: "landscaping", phone: "(201) 555-0100", city: "Secaucus" };
  it("absent fields give null, so older forms and senders are unchanged", () => {
    const p = parseContent(base);
    expect(p.ok && p.value.facebookUrl).toBe(null);
    expect(p.ok && p.value.instagramUrl).toBe(null);
  });
  it("normalises and reports errors per field; free-text link rule stays", () => {
    const p = parseContent({ ...base, facebookUrl: "facebook.com/greenyards", instagramUrl: "@greenyards" });
    expect(p.ok && p.value.facebookUrl).toBe("https://www.facebook.com/greenyards");
    expect(p.ok && p.value.instagramUrl).toBe("https://www.instagram.com/greenyards/");
    const bad = parseContent({ ...base, facebookUrl: "https://evil.com", instagramUrl: "javascript:1" });
    expect(!bad.ok && Object.keys(bad.errors).sort()).toEqual(["facebookUrl", "instagramUrl"]);
    const free = parseContent({ ...base, about: "see https://facebook.com/greenyards" });
    expect(!free.ok && free.errors.about).toBe("Links aren't allowed here.");
  });
});

// ---------------------------------------------------------------------------
// Render

const siteWith = (extra: Record<string, string> = {}, category = "landscaping", template = "spotlight"): Site => {
  const p = parseContent({ businessName: 'Green "Yards" <b>', category, phone: "(201) 555-0100", city: "Secaucus", template, ...extra });
  if (!p.ok) throw new Error(JSON.stringify(p.errors));
  return { ...p.value, slug: "x", photos: [], status: "live", source: "web", editKeyHash: "x", createdAt: "2026-11-15T00:00:00Z", updatedAt: "2026-11-15T00:00:00Z" };
};
const ctxR = { siteUrl: "https://x.3pandasite.test/", assetOrigin: "https://x.3pandasite.test", homeUrl: "https://h.test" };
const FB = "https://www.facebook.com/greenyards";
const IG = "https://www.instagram.com/greenyards/";

describe("customer site footer", () => {
  it("shows nothing when no link is set (and for an older record with no fields)", () => {
    const old = siteWith();
    delete (old as { facebookUrl?: unknown }).facebookUrl;
    delete (old as { instagramUrl?: unknown }).instagramUrl;
    for (const s of [siteWith(), old]) {
      const html = renderSite(s, ctxR);
      expect(html).not.toContain('class="social"');
      expect(html).not.toContain("sameAs");
      expect(html).not.toContain("facebook.com");
    }
  });

  for (const template of ["spotlight", "split", "editorial"]) {
    it(`${template}: icons with the right attributes, above the SiteVault credit, plus sameAs`, () => {
      const html = renderSite(siteWith({ facebookUrl: "greenyards", instagramUrl: "@greenyards" }, "landscaping", template), ctxR);
      const nav = /<nav class="social" aria-label="Social media">(.*?)<\/nav>/s.exec(html)?.[1] ?? "";
      expect(nav).toContain(`<a href="${FB}" target="_blank" rel="noopener noreferrer nofollow" aria-label="Facebook (opens in a new tab)" title="Facebook">`);
      expect(nav).toContain(`<a href="${IG}" target="_blank" rel="noopener noreferrer nofollow" aria-label="Instagram (opens in a new tab)" title="Instagram">`);
      expect(html.indexOf('class="social"')).toBeLessThan(html.indexOf("Website by"));
      expect(html).toContain(`"sameAs":["${FB}","${IG}"]`);
      // No script, embed or third-party load added.
      expect(nav).not.toMatch(/<script|<iframe|<img|src=/i);
    });
  }

  it("only one icon when only one is set", () => {
    const html = renderSite(siteWith({ instagramUrl: "greenyards" }), ctxR);
    expect(html).toContain(IG);
    expect(html).not.toContain("facebook.com");
    expect(html).toContain(`"sameAs":["${IG}"]`);
  });

  it("escapes the link even if a record was tampered with", () => {
    const s = siteWith();
    s.facebookUrl = 'https://www.facebook.com/x"><script>alert(1)</script>';
    const html = renderSite(s, ctxR);
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
  });

  it("44px targets, visible focus and 4.5:1 icon colour on every category palette", () => {
    const html = renderSite(siteWith({ facebookUrl: "a" }), ctxR);
    // Chip-less inline icons (BorrowVault-style), but the tap target stays 44px.
    expect(html).toMatch(/\.social a\{[^}]*width:44px;height:44px/);
    expect(html).not.toMatch(/\.social a\{[^}]*border:/);
    expect(html).toContain("a:focus-visible");
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const [key, cat] of Object.entries(CATEGORIES)) {
      const t = themeFor(key as never, cat.brand);
      // Icon = muted on the footer (page) background; hover deepens to ink.
      expect(ratio(t.muted, t.bg), key).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.ink, t.bg), key).toBeGreaterThanOrEqual(4.5);
    }
  });
});

// ---------------------------------------------------------------------------
// Routes

const ORIGIN = "https://sitevault.test";
const TOKEN = "internal-token";
let sites: Map<string, string>;
let env: Record<string, unknown>;

beforeEach(() => {
  sites = new Map();
  const objects = new Map<string, { etag: string; uploaded: Date }>();
  let etag = 0;
  env = {
    SITES: {
      async get(key: string, type?: string) {
        const v = sites.get(key);
        return v === undefined ? null : type === "json" ? JSON.parse(v) : v;
      },
      async put(key: string, value: string) {
        sites.set(key, value);
      },
      async delete(key: string) {
        sites.delete(key);
      },
      async list({ prefix = "" }: { prefix?: string } = {}) {
        return { keys: [...sites.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
      },
    },
    PHOTOS: {
      async put(key: string, _v: unknown, opts?: { onlyIf?: Headers | { etagMatches: string } }) {
        const cur = objects.get(key);
        const c = opts?.onlyIf;
        if (c instanceof Headers && c.get("if-none-match") === "*" && cur) return null;
        const o = { etag: String((etag += 1)), uploaded: new Date() };
        objects.set(key, o);
        return o;
      },
      async head(key: string) {
        return objects.get(key) ?? null;
      },
      async get() {
        return null;
      },
      async delete() {},
    },
    PUBLIC_ORIGIN: ORIGIN,
    SITES_DOMAIN: "3pandasite.test",
    INTERNAL_TOKEN: TOKEN,
    BILLING: "off",
    DAILY_CREATE_LIMIT: "50",
    ADMIN_EMAILS: "",
  };
});

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const call = (url: string, init: RequestInit = {}) => worker.fetch(new Request(url, { redirect: "manual", ...init }) as never, env as never, ctx);
let n = 0;
function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  n += 1;
  for (const [k, v] of Object.entries({ businessName: "Green Lawns", category: "landscaping", phone: `(555) 201-${2000 + n}`, city: "Edison", ...fields })) f.set(k, v);
  return f;
}
const internal = (fields: Record<string, string>) => call(`${ORIGIN}/api/internal/sites`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form(fields) });
const web = (fields: Record<string, string>) =>
  call(`${ORIGIN}/api/sites`, { method: "POST", headers: { accept: "application/json", origin: ORIGIN, "cf-connecting-ip": "192.0.2.1" }, body: form({ attest: "yes", acct_email: `o${n}@example.com`, acct_password: "long-enough-pw-1", ...fields }) });
const siteKeys = () => [...sites.keys()].filter((k) => k.startsWith("site:")).map((k) => k.slice(5));
const stored = (slug: string) => JSON.parse(sites.get(`site:${slug}`)!) as Site;
const page = async (slug: string) => (await call(`https://${slug}.3pandasite.test/`, { headers: { "user-agent": "Mozilla/5.0" } })).text();

describe("routes", () => {
  it("public builder: create with links, shows the footer icons; bad link is refused", async () => {
    const res = await web({ facebookUrl: "https://m.facebook.com/greenlawns?x=1", instagramUrl: "@greenlawns" });
    expect(res.status).toBe(200);
    const [slug] = siteKeys() as [string];
    expect(stored(slug).facebookUrl).toBe("https://www.facebook.com/greenlawns");
    expect(stored(slug).instagramUrl).toBe("https://www.instagram.com/greenlawns/");
    const html = await page(slug);
    expect(html).toContain('href="https://www.facebook.com/greenlawns"');
    expect(html).toContain('href="https://www.instagram.com/greenlawns/"');

    const bad = await web({ facebookUrl: "https://evil.com/x" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain("Facebook page address");
    expect(siteKeys().length).toBe(1);
  });

  it("public builder: no links = no fields stored as links, no icons", async () => {
    expect((await web({})).status).toBe(200);
    const [slug] = siteKeys() as [string];
    expect(stored(slug).facebookUrl ?? null).toBe(null);
    expect(await page(slug)).not.toContain('class="social"');
  });

  it("edit save: sets, changes and clears the links; the edit page shows them", async () => {
    const made = (await (await internal({ facebookUrl: "greenlawns" })).json()) as { slug: string; editUrl: string };
    const key = new URL(made.editUrl).searchParams.get("k")!;
    const save = (extra: Record<string, string>) =>
      call(`${ORIGIN}/api/sites/${made.slug}`, { method: "POST", headers: { accept: "application/json", origin: ORIGIN }, body: form({ attest: "yes", key, slug: made.slug, ...extra }) });
    expect((await save({ facebookUrl: "fb.com/newpage", instagramUrl: "greenlawns" })).status).toBe(200);
    expect(stored(made.slug).facebookUrl).toBe("https://www.facebook.com/newpage");
    expect(stored(made.slug).instagramUrl).toBe("https://www.instagram.com/greenlawns/");
    const edit = await (await call(`${ORIGIN}/edit/${made.slug}?k=${key}`)).text();
    expect(edit).toContain('name="facebookUrl"');
    expect(edit).toContain('value="https://www.facebook.com/newpage"');
    expect(edit).toContain("Your Facebook page");
    expect(edit).toContain("Your Instagram");
    // Invalid: refused, nothing changes.
    const bad = await save({ facebookUrl: "javascript:alert(1)" });
    expect(bad.status).toBe(400);
    expect(stored(made.slug).facebookUrl).toBe("https://www.facebook.com/newpage");
    // Cleared.
    expect((await save({ facebookUrl: "", instagramUrl: "" })).status).toBe(200);
    expect(stored(made.slug).facebookUrl).toBe(null);
    expect(await page(made.slug)).not.toContain('class="social"');
  });

  it("internal create: optional facebookUrl / instagramUrl; absent = unchanged behaviour", async () => {
    const withLinks = await internal({ facebookUrl: "greenlawns", instagramUrl: "https://instagram.com/greenlawns" });
    expect(withLinks.status).toBe(201);
    const a = (await withLinks.json()) as { slug: string };
    expect(stored(a.slug).facebookUrl).toBe("https://www.facebook.com/greenlawns");
    expect(stored(a.slug).instagramUrl).toBe("https://www.instagram.com/greenlawns/");
    expect(await page(a.slug)).toContain('rel="noopener noreferrer nofollow"');

    const without = await internal({});
    expect(without.status).toBe(201);
    const b = (await without.json()) as { slug: string };
    expect(stored(b.slug).facebookUrl ?? null).toBe(null);
    expect(await page(b.slug)).not.toContain('class="social"');

    const bad = await internal({ instagramUrl: "https://evil.com/x" });
    expect(bad.status).toBe(400);
  });

  it("POST /preview renders the links and refuses bad ones", async () => {
    const post = (extra: Record<string, string>) => call(`${ORIGIN}/preview`, { method: "POST", headers: { origin: ORIGIN }, body: form(extra) });
    const ok = await post({ facebookUrl: "greenlawns", instagramUrl: "greenlawns" });
    expect(ok.status).toBe(200);
    const html = await ok.text();
    expect(html).toContain('href="https://www.facebook.com/greenlawns"');
    expect(html).toContain('href="https://www.instagram.com/greenlawns/"');
    expect((await post({ facebookUrl: "https://evil.com" })).status).toBe(400);
    expect(sites.size).toBe(0);
  });

  it("the builder page and privacy page mention the feature", async () => {
    const builder = await (await call(`${ORIGIN}/new`)).text();
    expect(builder).toContain('name="facebookUrl"');
    expect(builder).toContain('name="instagramUrl"');
    const privacy = await (await call(`${ORIGIN}/privacy`)).text();
    expect(privacy).toContain("does not embed anything from those services");
  });
});
