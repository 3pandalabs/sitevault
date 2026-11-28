// Referral program, SiteVault side (2026-11-28). The program itself (codes,
// attribution, commissions, payouts) lives in AdVault's API (advault
// lib/referrals, migration 0052), because the account store is shared.
// SiteVault only:
//   1. on a MAIN-host page opened with ?ref=CODE, sets the shared cookie
//      `3pl_ref=CODE` (60 days, Domain=3pandalabs.com, first click wins) and
//      counts one click (totals only) — the SAME rules as AdVault's
//      web/src/lib/referral.ts, so either site's link works on both;
//   2. sends the cookie's code with a sign-up (POST /internal/sitevault/accounts
//      referralCode), where AdVault credits it once;
//   3. forwards each PAID SiteVault Stripe event to AdVault
//      (POST /internal/sitevault/referral-payments), which earns commission on it.
// Customer sites never get the cookie. Pure; tested in test/referral.test.ts.

export const REF_COOKIE = "3pl_ref";
export const REF_COOKIE_DAYS = 60;
export const REF_PARENT_DOMAIN = "3pandalabs.com";
const CODE_RE = /^[A-Z0-9]{6,16}$/;

export function normalizeRefCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const c = raw.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

export function refFromCookies(cookieHeader: string | null | undefined): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== REF_COOKIE) continue;
    try {
      return normalizeRefCode(decodeURIComponent(part.slice(i + 1).trim()));
    } catch {
      return null;
    }
  }
  return null;
}

/** Set-Cookie for this visit, or null (no valid ?ref=, or a referral cookie already there: first click wins). */
export function refCookieToSet(url: URL, cookieHeader: string | null | undefined): string | null {
  const code = normalizeRefCode(url.searchParams.get("ref"));
  if (!code || refFromCookies(cookieHeader)) return null;
  const host = url.hostname.toLowerCase();
  const ours = host === REF_PARENT_DOMAIN || host.endsWith(`.${REF_PARENT_DOMAIN}`);
  const parts = [`${REF_COOKIE}=${code}`, "Path=/", `Max-Age=${REF_COOKIE_DAYS * 86_400}`, "SameSite=Lax"];
  if (ours) parts.push(`Domain=${REF_PARENT_DOMAIN}`, "Secure");
  return parts.join("; ");
}

/** Should this landing count as a click? A ?ref= code the browser doesn't already carry. */
export function refClickCode(url: URL, cookieHeader: string | null | undefined): string | null {
  const code = normalizeRefCode(url.searchParams.get("ref"));
  if (!code || refFromCookies(cookieHeader) === code) return null;
  return code;
}

// ---------------------------------------------------------------------------
// Paid Stripe events -> AdVault

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const STRIPE_ID_RE = /^(pi|ch|in|cs|py)_[A-Za-z0-9_]+$/;
const idOf = (v: unknown): string | null => {
  const s = typeof v === "string" ? v : typeof obj(v).id === "string" ? (obj(v).id as string) : null;
  return s && STRIPE_ID_RE.test(s) ? s : null;
};

export type ReferralPayment = { stripeEventId: string; sourceId: string; amountMinor: number; currency: string; stripeRefs: string[] };

/**
 * A SiteVault payment worth a commission, from an already-verified Stripe
 * event SiteVault has accepted as its own. Subscriptions are counted on
 * `invoice.paid` (first year and renewals); `checkout.session.completed`
 * only for one-time payments (credits), because a subscription checkout's
 * money is also its first invoice and would count twice.
 */
export function referralPaymentFromStripe(evt: unknown): ReferralPayment | null {
  const e = obj(evt);
  const o = obj(obj(e.data).object);
  const id = typeof e.id === "string" ? e.id : "";
  if (!id) return null;
  let amount: number;
  if (e.type === "invoice.paid") amount = Number(o.amount_paid ?? 0);
  else if (e.type === "checkout.session.completed" && o.mode === "payment" && o.payment_status === "paid") amount = Number(o.amount_total ?? 0);
  else return null;
  const sourceId = idOf(o.id);
  if (!sourceId || !Number.isFinite(amount) || amount <= 0) return null;
  const refs = new Set<string>();
  for (const v of [o.id, o.payment_intent, o.charge, o.invoice, o.latest_charge]) {
    const r = idOf(v);
    if (r) refs.add(r);
  }
  for (const p of (obj(o.payments).data as unknown[] | undefined) ?? []) {
    const pay = obj(obj(p).payment);
    for (const v of [pay.payment_intent, pay.charge]) {
      const r = idOf(v);
      if (r) refs.add(r);
    }
  }
  return { stripeEventId: id, sourceId, amountMinor: Math.round(amount), currency: String(o.currency ?? "").toUpperCase(), stripeRefs: [...refs].sort() };
}
