// Ambassador referral program, SiteVault side (2026-12-23). Helpers share a
// personal link (?ref=CODE); 3PandaLabs pays the helper per QUALIFIED customer.
// The person who signs up gets NOTHING (Google Play bans incentivised
// installs): no reward, discount or credit anywhere. Same data model and
// /metrics shape as evitevault #225, prepvault #23 and taxvault #21, so the
// admin Ambassadors tab (counts.3pandalabs.com) reads every app the same way.
//
// Separate from the older partner program in referral.ts (cookie 3pl_ref,
// commissions held in AdVault): that one is untouched.
//
// - Capture: a main-host GET with ?ref=CODE sets the host-only cookie `sv_ref`
//   (first code wins, 30 days) plus a random `sv_dev` device cookie, counts one
//   click at counts.3pandalabs.com/ref/click, and Play links get
//   referrer=ref%3DCODE.
// - Sign-up (/signup or the build form): the account is tagged once with the
//   code; the tag never changes. Device and network /24 (/48 for IPv6) are
//   stored only as salted hashes.
// - activated_at = the account's first website built. QUALIFIED = first paid
//   website published within 30 days of sign-up, the payment not refunded
//   within 14 days (so it counts once those 14 days are over), not flagged.
//   Worth AMBASSADOR_POINTS points (the admin tab edits the real value).
// - Flags (never count): same device as an earlier tagged account; more than
//   3 sign-ups for one code from one network in 24 hours.
// Pure rules are unit-tested; D1 helpers fail open (a stats failure never
// breaks sign-up or a payment).

const DAY_MS = 24 * 60 * 60 * 1000;

/** Points one qualified customer earns the ambassador. Config only: the admin can edit it later. */
export const AMBASSADOR_POINTS = 10;
/** Suggested points per action (config only; the admin tab edits the real values). */
export const ACTION_POINTS = { site_published: 3, domain_connected: 3, renewed_second_month: 5 } as const;
export const REF_KEEP_DAYS = 30;
/** Paid within this many days of sign-up. */
export const QUALIFY_DAYS = 30;
/** A refund or dispute inside this many days of the payment cancels it. */
export const REFUND_WINDOW_DAYS = 14;
/** More than this many sign-ups for one code from one network... */
export const BURST_MAX = 3;
/** ...within this many hours flags the extras. */
export const BURST_HOURS = 24;
export const IPV4_PREFIX = 24;
export const IPV6_PREFIX = 48;

export const REF_COOKIE = "sv_ref";
export const DEV_COOKIE = "sv_dev";
export const CLICK_URL = "https://counts.3pandalabs.com/ref/click";
export const APP_ID = "sitevault";

export type FlagReason = "same_device" | "ip_burst";

// --- codes ------------------------------------------------------------------

const CODE_RE = /^[A-Z0-9]{4,20}$/;

/** A code as typed in a link: uppercased, A-Z0-9, 4-20 long; else null. */
export function cleanRefCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const c = v.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

function cookieValue(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function ambassadorCodeFromCookies(header: string | null | undefined): string | null {
  return cleanRefCode(cookieValue(header, REF_COOKIE));
}

const DEV_RE = /^[a-f0-9]{32}$/;
export function deviceIdFromCookies(header: string | null | undefined): string | null {
  const v = cookieValue(header, DEV_COOKIE);
  return v && DEV_RE.test(v) ? v : null;
}

function cookie(name: string, value: string, secure: boolean): string {
  return `${name}=${value}; Path=/; Max-Age=${REF_KEEP_DAYS * 86_400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/**
 * Set-Cookie headers for a landing on `url`. First code wins: nothing is set
 * when a valid ambassador cookie is already there. The device cookie is made
 * once, only together with a code.
 */
export function ambassadorCookiesToSet(url: URL, cookieHeader: string | null | undefined, newDeviceId: () => string): string[] {
  const found = cleanRefCode(url.searchParams.get("ref"));
  if (!found || ambassadorCodeFromCookies(cookieHeader)) return [];
  const secure = url.protocol === "https:";
  const out = [cookie(REF_COOKIE, found, secure)];
  if (!deviceIdFromCookies(cookieHeader)) out.push(cookie(DEV_COOKIE, newDeviceId(), secure));
  return out;
}

/** A click worth counting: a valid code that the browser doesn't already carry. */
export function ambassadorClickCode(url: URL, cookieHeader: string | null | undefined): string | null {
  const found = cleanRefCode(url.searchParams.get("ref"));
  return found && ambassadorCodeFromCookies(cookieHeader) !== found ? found : null;
}

export function randomDeviceId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Adds &referrer=ref%3DCODE to this app's Google Play links in a page. */
export function playLinksWithReferrer(html: string, playUrl: string, code: string | null): string {
  if (!code || !html.includes(playUrl)) return html;
  return html.split(playUrl).join(`${playUrl}&amp;referrer=ref%3D${code}`);
}

// --- networks and hashes ----------------------------------------------------

/** The /24 of an IPv4 address or the /48 of an IPv6 one, as a string to hash; null if unparseable. */
export function networkPrefix(ip: string | null | undefined): string | null {
  if (!ip) return null;
  let a = ip.trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (mapped) a = mapped[1] as string;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const p = v4.slice(1).map(Number);
    if (p.some((n) => n > 255)) return null;
    return `${p[0]}.${p[1]}.${p[2]}.0/${IPV4_PREFIX}`;
  }
  if (!a.includes(":") || !/^[0-9a-f:]+$/i.test(a)) return null;
  const halves = a.toLowerCase().split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return `${groups.slice(0, IPV6_PREFIX / 16).map((g) => parseInt(g, 16).toString(16)).join(":")}::/${IPV6_PREFIX}`;
}

/** Salted SHA-256 (hex) of a device id or network prefix; `kind` keeps the two apart. */
export async function saltedHash(salt: string, kind: "dev" | "net", value: string): Promise<string> {
  const data = new TextEncoder().encode(`sitevault-ambassador-v1|${salt}|${kind}|${value}`);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (b) => b.toString(16).padStart(2, "0")).join("");
}

// --- rules --------------------------------------------------------------------

/** Flag decided at sign-up. Same device wins when both apply. */
export function signupFlagReason(input: { earlierOnDevice: number; earlierBurst: number }): FlagReason | null {
  if (input.earlierOnDevice > 0) return "same_device";
  if (input.earlierBurst >= BURST_MAX) return "ip_burst";
  return null;
}

export type RefAccount = {
  signupAt: number;
  flagReason: string | null;
  activatedAt: number | null;
  paidAt: number | null;
  refundedAt: number | null;
};

/** Paid in time: at or after sign-up and within QUALIFY_DAYS. */
export function paidInTime(a: Pick<RefAccount, "signupAt" | "paidAt">): boolean {
  return a.paidAt != null && a.paidAt >= a.signupAt && a.paidAt - a.signupAt <= QUALIFY_DAYS * DAY_MS;
}

/** A refund/dispute at `at` cancels a payment made at `paidAt` only inside the window. */
export function refundCancels(paidAt: number, at: number): boolean {
  return at >= paidAt && at - paidAt <= REFUND_WINDOW_DAYS * DAY_MS;
}

/** Qualified: not flagged, paid in time, not refunded, and the refund window is over. */
export function isQualified(a: RefAccount, now: number): boolean {
  return !a.flagReason && paidInTime(a) && a.refundedAt == null && now - (a.paidAt as number) >= REFUND_WINDOW_DAYS * DAY_MS;
}

/** Stripe object ids on a refund/dispute event (charge, payment intent, invoice), or [] for any other event. */
export function refundRefs(evt: unknown): string[] {
  const e = (evt && typeof evt === "object" ? evt : {}) as Record<string, unknown>;
  const o = ((e.data as Record<string, unknown> | undefined)?.object ?? {}) as Record<string, unknown>;
  let ids: unknown[];
  if (e.type === "charge.refunded") {
    if (!(Number(o.amount_refunded) > 0)) return [];
    ids = [o.id, o.payment_intent, o.invoice];
  } else if (e.type === "charge.dispute.created") {
    ids = [o.charge, o.payment_intent];
  } else return [];
  return [...new Set(ids.filter((v): v is string => typeof v === "string" && /^(pi|ch|in|py)_[A-Za-z0-9_]+$/.test(v)))];
}

// --- D1 (all fail open) ------------------------------------------------------------

type Db = D1Database;

async function one<T>(db: Db, sql: string, ...args: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...args).first<T>()) ?? null;
}

/** Tag a new account with the ambassador code (once; a second call changes nothing). */
export async function recordSignup(
  db: Db | undefined,
  salt: string,
  input: { accountId: string; code: string; deviceId: string | null; ip: string | null; now: number },
): Promise<void> {
  if (!db) return;
  try {
    const net = networkPrefix(input.ip);
    const dev = input.deviceId ? await saltedHash(salt, "dev", input.deviceId) : null;
    const netHash = net ? await saltedHash(salt, "net", net) : null;
    const onDevice = dev ? ((await one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM ambassador_accounts WHERE device_hash = ?", dev))?.n ?? 0) : 0;
    const burst = netHash
      ? ((await one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM ambassador_accounts WHERE ref_code = ? AND net_hash = ? AND signup_at > ?", input.code, netHash, input.now - BURST_HOURS * 3_600_000))?.n ?? 0)
      : 0;
    const flag = signupFlagReason({ earlierOnDevice: onDevice, earlierBurst: burst });
    await db
      .prepare("INSERT OR IGNORE INTO ambassador_accounts (account_id, ref_code, signup_at, device_hash, net_hash, flag_reason) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(input.accountId, input.code, input.now, dev, netHash, flag)
      .run();
  } catch (err) {
    console.warn("ambassador signup failed", String(err));
  }
}

/** First website built. No-op for an account that isn't tagged. */
export async function markActivated(db: Db | undefined, accountId: string, now: number): Promise<void> {
  if (!db) return;
  try {
    await db.prepare("UPDATE ambassador_accounts SET activated_at = ? WHERE account_id = ? AND activated_at IS NULL").bind(now, accountId).run();
  } catch (err) {
    console.warn("ambassador activate failed", String(err));
  }
}

/** First paid website published; keeps the Stripe ids so a refund can be matched. */
export async function markPaid(db: Db | undefined, accountId: string, refs: string[], now: number): Promise<void> {
  if (!db) return;
  try {
    const res = await db
      .prepare("UPDATE ambassador_accounts SET paid_at = ?, activated_at = COALESCE(activated_at, ?), site_published_at = COALESCE(site_published_at, ?) WHERE account_id = ? AND paid_at IS NULL")
      .bind(now, now, now, accountId)
      .run();
    // Only the first payment (the one that can qualify) needs its refs kept.
    if (res && (res as { meta?: { changes?: number } }).meta?.changes === 0) return;
    for (const ref of refs) {
      await db.prepare("INSERT OR IGNORE INTO ambassador_payments (ref, account_id) VALUES (?, ?)").bind(ref, accountId).run();
    }
  } catch (err) {
    console.warn("ambassador paid failed", String(err));
  }
}

/** A refund/dispute: cancels the account's payment when it lands inside the 14-day window. */
export async function markRefunded(db: Db | undefined, refs: string[], now: number): Promise<void> {
  if (!db || refs.length === 0) return;
  try {
    for (const ref of refs) {
      await db
        .prepare(
          "UPDATE ambassador_accounts SET refunded_at = ? WHERE refunded_at IS NULL AND paid_at IS NOT NULL AND ? - paid_at <= ? AND account_id IN (SELECT account_id FROM ambassador_payments WHERE ref = ?)",
        )
        .bind(now, now, REFUND_WINDOW_DAYS * DAY_MS, ref)
        .run();
    }
  } catch (err) {
    console.warn("ambassador refund failed", String(err));
  }
}

/** Distinct tagged accounts (flagged excluded) that did each action, all-time. */
export type ActionCounts = { site_published: number; domain_connected: number; renewed_second_month: number };
export type ReferralRow = { code: string; signups: number; activated: number; qualified: number; flagged: number; actions: ActionCounts };

/** An owner's first website live (set once). No-op for an untagged account. */
export async function markSitePublished(db: Db | undefined, accountId: string, now: number): Promise<void> {
  if (!db) return;
  try {
    await db.prepare("UPDATE ambassador_accounts SET site_published_at = ? WHERE account_id = ? AND site_published_at IS NULL").bind(now, accountId).run();
  } catch (err) {
    console.warn("ambassador site_published failed", String(err));
  }
}

/** First custom domain connected and verified (set once). SiteVault has no custom domains yet: call this when it ships. */
export async function markDomainConnected(db: Db | undefined, accountId: string, now: number): Promise<void> {
  if (!db) return;
  try {
    await db.prepare("UPDATE ambassador_accounts SET domain_connected_at = ? WHERE account_id = ? AND domain_connected_at IS NULL").bind(now, accountId).run();
  } catch (err) {
    console.warn("ambassador domain_connected failed", String(err));
  }
}

/** Second paid period (a subscription_cycle invoice after the first payment), set once; never on a refunded/disputed account. */
export async function markRenewed(db: Db | undefined, accountId: string, now: number): Promise<void> {
  if (!db) return;
  try {
    await db
      .prepare("UPDATE ambassador_accounts SET renewed_at = ? WHERE account_id = ? AND renewed_at IS NULL AND paid_at IS NOT NULL AND refunded_at IS NULL")
      .bind(now, accountId)
      .run();
  } catch (err) {
    console.warn("ambassador renewed failed", String(err));
  }
}

/** Shapes raw rows into the /metrics form: numbers coerced, sorted by code. Aggregates only. */
export function shapeReferralRows(rows: Array<Record<string, unknown>>): ReferralRow[] {
  return rows
    .map((r) => ({
      code: String(r.code),
      signups: Number(r.signups) || 0,
      activated: Number(r.activated) || 0,
      qualified: Number(r.qualified) || 0,
      flagged: Number(r.flagged) || 0,
      actions: {
        site_published: Number(r.site_published) || 0,
        domain_connected: Number(r.domain_connected) || 0,
        renewed_second_month: Number(r.renewed_second_month) || 0,
      },
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** /metrics `referrals`: per code, counts only. Flagged accounts count as signups and flagged, never as activated or qualified. */
export async function referralMetrics(db: Db | undefined, now: number): Promise<ReferralRow[]> {
  if (!db) return [];
  try {
    const res = await db
      .prepare(
        `SELECT ref_code AS code,
           COUNT(*) AS signups,
           SUM(CASE WHEN flag_reason IS NULL AND activated_at IS NOT NULL THEN 1 ELSE 0 END) AS activated,
           SUM(CASE WHEN flag_reason IS NULL AND paid_at IS NOT NULL AND paid_at >= signup_at AND paid_at - signup_at <= ?1
                     AND refunded_at IS NULL AND ?2 - paid_at >= ?3 THEN 1 ELSE 0 END) AS qualified,
           SUM(CASE WHEN flag_reason IS NOT NULL THEN 1 ELSE 0 END) AS flagged,
           SUM(CASE WHEN flag_reason IS NULL AND site_published_at IS NOT NULL THEN 1 ELSE 0 END) AS site_published,
           SUM(CASE WHEN flag_reason IS NULL AND domain_connected_at IS NOT NULL THEN 1 ELSE 0 END) AS domain_connected,
           SUM(CASE WHEN flag_reason IS NULL AND renewed_at IS NOT NULL THEN 1 ELSE 0 END) AS renewed_second_month
         FROM ambassador_accounts GROUP BY ref_code`,
      )
      .bind(QUALIFY_DAYS * DAY_MS, now, REFUND_WINDOW_DAYS * DAY_MS)
      .all<Record<string, unknown>>();
    return shapeReferralRows(res.results ?? []);
  } catch (err) {
    console.warn("ambassador metrics failed", String(err));
    return [];
  }
}
