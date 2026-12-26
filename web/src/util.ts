// Small pure helpers. No Worker APIs here except Web Crypto, so the tests
// run in plain Node.

/** HTML-escape for text AND attribute values. Every user string goes through this. */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "Bella's Hair & Nails" + "Secaucus" -> "bellas-hair-nails-secaucus". */
export function slugify(...parts: string[]): string {
  const joined = parts.join(" ");
  return asciiSlug(joined) || fallbackSlug(joined);
}

/** A name with no Latin letters or digits (Hindi/Devanagari only) gets a stable "shop-<6 chars>" slug from its text, never an empty one. */
function fallbackSlug(text: string): string {
  const t = text.normalize("NFC").trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return ""; // only punctuation/space: still no slug
  let h = 0x811c9dc5; // FNV-1a over UTF-16 units: deterministic, so the same name always maps to the same slug
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0;
  return `shop-${h.toString(36).padStart(6, "0").slice(-6)}`;
}

/** The Latin-only slug: "" when nothing Latin is left. Use where an empty result means "none" (e.g. a town). */
export function asciiSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

/** "IN" for a site whose owner is in India (Site.country); anything else = the US behaviour. */
export type PhoneRegion = "IN" | undefined;

/**
 * Indian national number from its digits, or null if they aren't one:
 * 10 digits starting 6-9, optionally behind a trunk 0 or the 91 country code
 * ("98765 43210", "098765 43210", "+91 98765 43210", "0091 ...").
 */
function indiaNational(digits: string): string | null {
  let d = digits.replace(/^00(?=91)/, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/**
 * A phone as an identity: "(201) 555-0100" / "+1 201 555 0100" -> "2015550100" (US numbers lose the 1).
 * With region "IN", "+91 98765 43210" / "098765 43210" / "98765 43210" all -> "9876543210"
 * (landlines and other shapes keep their digits). The US result is unchanged.
 */
export function phoneIdentity(phone: string, region?: PhoneRegion): string {
  const d = phone.replace(/\D/g, "");
  if (region === "IN") {
    const n = indiaNational(d);
    if (n) return n;
  }
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
}

/** Digits only, keeping a leading +. "(201) 555-0100" -> "2015550100". */
export function phoneDigits(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

/**
 * tel: target. US 10-digit numbers get +1 so they dial from any phone.
 * With region "IN" an Indian mobile ("98765 43210", "098765 43210", "91 98765 43210") gets +91 instead,
 * so a 10-digit Indian number never dials +1. A number typed with its own "+" is left as typed.
 */
export function telHref(phone: string, region?: PhoneRegion): string {
  const d = phoneDigits(phone);
  if (d.startsWith("+")) return `tel:${d}`;
  if (region === "IN") {
    const n = indiaNational(d);
    if (n) return `tel:+91${n}`;
  }
  if (d.length === 10) return `tel:+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `tel:+${d}`;
  return `tel:${d}`;
}

export function smsHref(phone: string, region?: PhoneRegion): string {
  return telHref(phone, region).replace(/^tel:/, "sms:");
}

/** Google Maps search link: no embed, no iframe, no third-party cookies on the page. */
export function mapsHref(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** Random URL-safe secret (the private edit key). */
export function randomKey(bytes = 24): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Constant-time compare for tokens and hashes. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** JSON for a <script type="application/ld+json"> block: no "</script>" breakout. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}
