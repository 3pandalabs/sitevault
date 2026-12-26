// What a site IS, and the rules for accepting one. Pure: no KV, no R2.
//
// The integrity rule, same as AdVault's ads: a site shows ONLY facts the
// business typed. Nothing is invented. And because these pages live on a
// 3PandaLabs hostname, free text may not contain links: a site is a business
// card, not a page that can send visitors elsewhere (that is how a free page
// builder becomes a phishing host).

import type { BookingSettings, GoogleRating } from "./leads.js";
import type { Billing } from "./billing.js";
import { asBrandColor, asTemplate, type TemplateKey } from "./templates.js";

export const CATEGORIES = {
  landscaping: { label: "Landscaping & lawn care", brand: "#166534" },
  cleaning: { label: "Cleaning", brand: "#115e59" },
  plumbing: { label: "Plumbing", brand: "#1e40af" },
  electrical: { label: "Electrical", brand: "#854d0e" },
  hvac: { label: "Heating & cooling", brand: "#1e3a8a" },
  handyman: { label: "Handyman & repairs", brand: "#7c2d12" },
  salon: { label: "Hair & beauty salon", brand: "#9d174d" },
  barber: { label: "Barber", brand: "#1f2937" },
  spa: { label: "Spa & wellness", brand: "#6b21a8" },
  restaurant: { label: "Restaurant & cafe", brand: "#9a3412" },
  bakery: { label: "Bakery", brand: "#92400e" },
  dentist: { label: "Dentist", brand: "#0e7490" },
  clinic: { label: "Medical clinic", brand: "#075985" },
  fitness: { label: "Fitness & yoga", brand: "#991b1b" },
  auto: { label: "Auto repair", brand: "#374151" },
  carwash: { label: "Car wash & detailing", brand: "#1d4ed8" },
  realestate: { label: "Real estate", brand: "#1e3a5f" },
  petcare: { label: "Pet care", brand: "#3f6212" },
  other: { label: "Other local business", brand: "#334155" },
} as const;

export type CategoryKey = keyof typeof CATEGORIES;

/**
 * A starting list of common services per business type, prefilled into the
 * builder's "Services and prices" box when the owner picks a category (only
 * while the box is empty or still holds an untouched suggestion). Names only,
 * no prices: the owner fills in their own — we never invent a business's prices.
 */
export const SERVICE_TEMPLATES: Record<CategoryKey, string> = {
  landscaping: "Lawn mowing\nSpring & fall cleanup\nHedge & shrub trimming\nMulching\nLeaf removal\nWeeding",
  cleaning: "Standard home cleaning\nDeep cleaning\nMove-in / move-out cleaning\nOffice cleaning\nCarpet cleaning",
  plumbing: "Leak repair\nDrain cleaning\nWater heater install\nFaucet & fixture install\nToilet repair\nEmergency call-out",
  electrical: "Outlet & switch install\nLighting installation\nCeiling fan install\nPanel upgrade\nTroubleshooting & repairs",
  hvac: "AC repair\nAC installation\nFurnace repair\nHeating installation\nSeasonal tune-up\nDuct cleaning",
  handyman: "Furniture assembly\nTV mounting\nDrywall repair\nPainting touch-ups\nDoor & lock repair\nGeneral repairs",
  salon: "Haircut & style\nHair colour\nHighlights\nBlow-dry\nManicure\nPedicure",
  barber: "Haircut\nBeard trim\nHot towel shave\nKids' haircut\nLine-up",
  spa: "Swedish massage\nDeep tissue massage\nFacial\nBody scrub\nAromatherapy",
  restaurant: "Dine-in\nTakeout & delivery\nCatering\nPrivate events\nDaily specials",
  bakery: "Custom cakes\nBirthday cakes\nWedding cakes\nCupcakes & pastries\nCatering orders",
  dentist: "Routine cleaning & exam\nFillings\nTeeth whitening\nCrowns & bridges\nRoot canal\nEmergency visits",
  clinic: "General consultation\nHealth check-up\nVaccinations\nLab tests\nMinor procedures",
  fitness: "Personal training\nGroup classes\nYoga classes\nMonthly membership\nDrop-in session",
  auto: "Oil change\nBrake service\nTire rotation & replacement\nEngine diagnostics\nAC service\nState inspection",
  carwash: "Exterior wash\nFull-service wash\nInterior cleaning\nFull detail\nWax & polish\nWash membership",
  realestate: "Buyer representation\nSeller listing\nHome valuation\nProperty management\nRental search",
  petcare: "Dog walking\nPet sitting\nGrooming\nBoarding\nNail trim",
  other: "",
};

/**
 * A weekly opening-hours skeleton prefilled into the builder's hours box when
 * it's empty, so the owner edits times rather than typing the whole week. Day
 * labels match what the customer site's schedule renders; the owner adjusts or
 * clears it, and it's kept once touched.
 */
/** Placeholder-style examples for owners in India (hours Mon-Sat, Sunday often off). */
export const HOURS_EXAMPLE_IN = "Mon-Sat 10am-8pm\nSun closed";
export const PHONE_EXAMPLE = "(201) 555-0100";
export const PHONE_EXAMPLE_IN = "+91 98765 43210";
/** The phone example for a region, used in the validation messages. */
export function phoneExample(region?: "IN"): string {
  return region === "IN" ? PHONE_EXAMPLE_IN : PHONE_EXAMPLE;
}

export const HOURS_TEMPLATE = [
  "Monday: 9:00 am - 5:00 pm",
  "Tuesday: 9:00 am - 5:00 pm",
  "Wednesday: 9:00 am - 5:00 pm",
  "Thursday: 9:00 am - 5:00 pm",
  "Friday: 9:00 am - 5:00 pm",
  "Saturday: Closed",
  "Sunday: Closed",
].join("\n");

export type Service = { name: string; price: string | null };

/** One customer testimonial: what they said, and who said it (name may be blank). */
export type Testimonial = { name: string; quote: string };

/**
 * A review left by a visitor to the published site (not the owner). Pending ones
 * live in KV (`revq:<slug>:<id>`) until the owner approves; approved ones are
 * denormalised onto the site record (`site.reviews`) so the public page needs no
 * extra lookup to render them.
 */
export type Review = { id: string; name: string; rating: number; text: string; createdAt: string };

/**
 * An extra business location beyond the primary one (address/city/phone). A
 * gym chain, say, lists each branch with its own address and phone; the site
 * shows a "Locations" button that opens a popup of all of them.
 */
export type Location = { name: string; address: string; phone: string };

/** A team member shown in the "Meet the team" section: their name and role. */
export type TeamMember = { name: string; role: string };

/** A frequently-asked question and its answer, shown in a native-HTML accordion. */
export type FaqItem = { q: string; a: string };

/** A real-estate featured listing: a photo (R2 key) plus facts the owner typed. */
export type Listing = { photo: string; price: string; details: string; status: string };

export type SiteContent = {
  businessName: string;
  category: CategoryKey;
  tagline: string;
  about: string;
  phone: string;
  email: string | null;
  address: string | null;
  city: string;
  serviceArea: string | null;
  hours: string | null;
  services: Service[];
  testimonials: Testimonial[];
  /** Extra locations beyond the primary address/city/phone. Empty = single location. */
  locations: Location[];
  offer: string | null;
  /** Which customer-site template (layout/style) to render. */
  template: TemplateKey;
  /** Owner-chosen brand colour (#rrggbb), overriding the category palette. null = category default. */
  brandColor: string | null;
  /** Show the first photo as the big hero banner (else a coloured banner). Default true. */
  heroPhoto: boolean;
  /** Dentist/clinic: insurance plans accepted, one per line. Empty = not shown. */
  insurance: string | null;
  /** "Meet the team" members (name + role). Empty = section not shown. */
  team: TeamMember[];
  /** Frequently-asked questions (all categories). Empty = section not shown. */
  faq: FaqItem[];
  /** Owner's Facebook page (https://www.facebook.com/...), see parseSocialLink. Absent/null = none. */
  facebookUrl?: string | null;
  /** Owner's Instagram profile (https://www.instagram.com/<handle>/). Absent/null = none. */
  instagramUrl?: string | null;
};

/** The legal/policy pages every customer site carries (copy in policies.ts). */
export type PolicyKind = "privacy" | "accessibility" | "cookies" | "terms";

export type Site = SiteContent & {
  slug: string;
  /** "IN" when the owner built the site from India (set once, at creation, while INDIA_MODE is on). Absent = US behaviour. */
  country?: "IN";
  photos: string[];
  /**
   * Made by a 3PandaLabs admin for testing: may share a phone number with
   * other sites, and never claims its number (so it can't block a customer).
   */
  adminTest?: boolean;
  /**
   * Before & after photo pairs of the business's own work (R2 keys under
   * sites/<slug>/, like photos). Up to MAX_BEFORE_AFTER. Absent = none.
   */
  beforeAfter?: BeforeAfter[];
  /**
   * Menu files a restaurant/bakery uploaded (R2 keys under sites/<slug>/, image
   * or PDF). Shown in a "Menu" section. Up to MAX_MENU. Absent = none.
   */
  menu?: string[];
  /** R2 key of a fitness business's uploaded class schedule (image or PDF). */
  schedule?: string;
  /** Real-estate featured listings (photo + price + details + status). Absent = none. */
  listings?: Listing[];
  /** Approved customer reviews (visitor-submitted, owner-moderated). Absent = none. */
  reviews?: Review[];
  /** R2 key of the business's video ad (AdVault sites only). */
  video?: string | null;
  /** Earlier addresses, each a permanent redirect to this one. */
  aliases?: string[];
  /** How many times the address was changed (capped). */
  renames?: number;
  /** Another live site had the same name in the same town at creation: admin review. */
  possibleDuplicateOf?: string;
  /**
   * Owner edits of the legal/policy pages (privacy, accessibility, cookies,
   * terms). A missing key means the auto-generated default is shown and stays
   * current; see policies.ts. Absent = every page is on its default.
   */
  policies?: Partial<Record<PolicyKind, string>>;
  /** Online booking requests (leads.ts). Absent = never set up. */
  booking?: BookingSettings;
  /** The owner's Google review link (leads.ts parseReviewLink: Google hosts only). */
  reviewLink?: string | null;
  /** Google Place ID (from AdVault's Maps prefill, or pasted by the owner): builds the review link when reviewLink is empty. */
  placeId?: string | null;
  /** The owner's own Google rating, typed by them (never fetched from Google). */
  googleRating?: GoogleRating | null;
  status: "live" | "removed";
  source: "web" | "advault";
  editKeyHash: string;
  /** Owner account id (accounts.ts). Absent = made before accounts, or not yet claimed. */
  ownerId?: string | null;
  /** Paid plans (billing.ts). Absent = made before billing started (early access). */
  billing?: Billing;
  createdAt: string;
  updatedAt: string;
};

export const MAX_PHOTOS = 8;
// Phone photos are large (a modern phone shoots 4-12 MB), and the browser's
// pre-upload shrink can't always run (HEIC it can't decode, no createImageBitmap).
// Accept the original: Cloudflare Images resizes it to a web-sized JPEG on store.
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
// HEIC/HEIF are the iPhone default; Cloudflare Images converts them to JPEG.
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const MAX_SERVICES = 12;
export const MAX_TESTIMONIALS = 3;
// Customer reviews (visitor-submitted, owner-moderated).
export const MAX_APPROVED_REVIEWS = 24; // shown on the site, newest first
export const MAX_PENDING_REVIEWS = 30; // queued awaiting moderation, per site
export const REVIEWS_PER_IP_PER_DAY = 3; // a visitor can leave at most this many
const MAX_REVIEW_NAME = 60;
const MAX_REVIEW_TEXT = 600;
export const MAX_LOCATIONS = 8; // extra locations beyond the primary
const MAX_LOCATION_NAME = 60;
const MAX_LOCATION_ADDRESS = 160;

/** One before & after pair: R2 keys of the two photos. */
export type BeforeAfter = { before: string; after: string };
export const MAX_BEFORE_AFTER = 2;
/** Multipart file fields for new pairs, [before, after] per pair (AdVault's contract). */
export const BEFORE_AFTER_FIELDS = [
  ["ba1Before", "ba1After"],
  ["ba2Before", "ba2After"],
] as const;
export type BeforeAfterField = (typeof BEFORE_AFTER_FIELDS)[number][number];
/** What AdVault may send for a pair: no HEIC (its photos are already web images). */
export const INTERNAL_BEFORE_AFTER_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * The trades where "before & after" photos of the work fit: building, repair,
 * outdoor, cleaning and vehicle work. Never health, medical, dental, cosmetic,
 * salon, spa, fitness or anything about bodies (Google restricts before/after
 * imagery of personal health and cosmetic results), nor food, retail or real
 * estate. The ONE list SiteVault checks before an owner may add pairs here.
 */
export const BEFORE_AFTER_CATEGORIES: readonly CategoryKey[] = [
  "landscaping",
  "cleaning",
  "plumbing",
  "electrical",
  "hvac",
  "handyman",
  "auto",
  "carwash",
];

export function beforeAfterAllowed(category: string): boolean {
  return (BEFORE_AFTER_CATEGORIES as readonly string[]).includes(category);
}

// ---------------------------------------------------------------------------
// Menu upload (restaurants & bakeries)

export const MAX_MENU = 6; // menu files per site (e.g. food, drinks, specials, pages)
export const MAX_MENU_BYTES = 10 * 1024 * 1024;
/** A menu file is an image or a PDF; stored as-is so the text stays legible. */
export const MENU_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MENU_TYPES = [...MENU_IMAGE_TYPES, "application/pdf"];

/** The food categories where a "Menu" section fits. The ONE list we check. */
export const MENU_CATEGORIES: readonly CategoryKey[] = ["restaurant", "bakery"];

export function menuAllowed(category: string): boolean {
  return (MENU_CATEGORIES as readonly string[]).includes(category);
}

/** A stored menu key points at a PDF (rendered as a link, not an inline image). */
export function isMenuPdf(key: string): boolean {
  return key.toLowerCase().endsWith(".pdf");
}

/**
 * Validate newly uploaded menu files against the per-site cap, type and size.
 * Pure: the caller checks the category. Returns the files unchanged when fine.
 */
export function checkMenu<F extends { type: string; size: number }>(files: F[], existing: number): string | null {
  if (!files.length) return null;
  if (existing + files.length > MAX_MENU) return `Up to ${MAX_MENU} menu files in total.`;
  for (const f of files) {
    if (!MENU_TYPES.includes(f.type)) return "A menu must be a PDF or a JPG, PNG or WebP image.";
    if (f.size > MAX_MENU_BYTES) return `Each menu file must be under ${Math.round(MAX_MENU_BYTES / 1024 / 1024)} MB.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Class schedule (fitness & yoga): one uploaded timetable, image or PDF.

/** Categories that get a "Class schedule" section. */
export const SCHEDULE_CATEGORIES: readonly CategoryKey[] = ["fitness"];

export function scheduleAllowed(category: string): boolean {
  return (SCHEDULE_CATEGORIES as readonly string[]).includes(category);
}

// ---------------------------------------------------------------------------
// Insurance accepted (dentist, medical clinic).

/** Categories that get an "Insurance accepted" section. */
export const INSURANCE_CATEGORIES: readonly CategoryKey[] = ["dentist", "clinic"];

export function insuranceAllowed(category: string): boolean {
  return (INSURANCE_CATEGORIES as readonly string[]).includes(category);
}

// ---------------------------------------------------------------------------
// Meet the team (people-facing businesses).

export const MAX_TEAM = 12;
const MAX_TEAM_NAME = 60;
const MAX_TEAM_ROLE = 80;

/** Categories where a "Meet the team" section fits. */
export const TEAM_CATEGORIES: readonly CategoryKey[] = ["salon", "barber", "spa", "dentist", "clinic", "fitness", "realestate", "petcare"];

export function teamAllowed(category: string): boolean {
  return (TEAM_CATEGORIES as readonly string[]).includes(category);
}

/** Team members, one per line: "Name | Role" (role optional). Name required. */
export function parseTeam(raw: string): TeamMember[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_TEAM)
    .map((line) => {
      const [name, ...rest] = line.split("|").map((p) => p.trim());
      return { name: name ?? "", role: rest.join(" ").trim() };
    })
    .filter((m) => m.name);
}

export function teamToText(team: TeamMember[] | undefined): string {
  // Sites saved before this field existed (and some AdVault-made ones) have no
  // team list at all; the edit page crashed on them (2026-11-20).
  team = team ?? [];
  return team.map((m) => [m.name, m.role].filter(Boolean).join(" | ")).join("\n");
}

// ---------------------------------------------------------------------------
// FAQ (all categories).

export const MAX_FAQ = 12;
const MAX_FAQ_Q = 160;
const MAX_FAQ_A = 600;

/** FAQs, one per line: "Question | Answer". Both required. */
export function parseFaq(raw: string): FaqItem[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_FAQ)
    .map((line) => {
      const [q, ...rest] = line.split("|").map((p) => p.trim());
      return { q: q ?? "", a: rest.join(" | ").trim() };
    })
    .filter((f) => f.q && f.a);
}

export function faqToText(faq: FaqItem[] | undefined): string {
  // Sites saved before this field existed (and some AdVault-made ones) have no
  // faq list at all; the edit page crashed on them (2026-11-20).
  faq = faq ?? [];
  return faq.map((f) => `${f.q} | ${f.a}`).join("\n");
}

// ---------------------------------------------------------------------------
// Featured listings (real estate).

export const MAX_LISTINGS = 6;
export const LISTING_STATUSES = ["For sale", "For rent", "Sold", "Rented", "Under offer"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];
const MAX_LISTING_PRICE = 24;
const MAX_LISTING_DETAILS = 120;

/** Categories that get a "Featured listings" section. */
export const LISTING_CATEGORIES: readonly CategoryKey[] = ["realestate"];

export function listingsAllowed(category: string): boolean {
  return (LISTING_CATEGORIES as readonly string[]).includes(category);
}

/** The per-slot form field names for new listings (photo + the three text fields). */
export const LISTING_SLOTS = Array.from({ length: MAX_LISTINGS }, (_, i) => ({
  photo: `listing${i + 1}Photo`,
  price: `listing${i + 1}Price`,
  details: `listing${i + 1}Details`,
  status: `listing${i + 1}Status`,
}));
export const LISTING_PHOTO_FIELDS: readonly string[] = LISTING_SLOTS.map((s) => s.photo);

export function normaliseListingStatus(raw: string): ListingStatus {
  const found = LISTING_STATUSES.find((s) => s.toLowerCase() === raw.trim().toLowerCase());
  return found ?? "For sale";
}

/**
 * Build new listings from the upload slots and their text fields. A slot counts
 * only when it has a photo; its price/details are validated. Pure: the caller
 * checks the category and stores the photos (passing back the stored key).
 */
export function pickListings<F extends { type: string; size: number }>(
  slots: { photo: F | undefined; price: string; details: string; status: string }[],
  opts: { existing: number; types: string[]; maxBytes: number },
): { ok: true; items: { photo: F; price: string; details: string; status: ListingStatus }[] } | { ok: false; error: string } {
  const items: { photo: F; price: string; details: string; status: ListingStatus }[] = [];
  for (const s of slots) {
    if (!s.photo) continue;
    if (!opts.types.includes(s.photo.type)) return { ok: false, error: "A listing photo must be a JPG, PNG or WebP image." };
    if (s.photo.size > opts.maxBytes) return { ok: false, error: `Each listing photo must be under ${Math.round(opts.maxBytes / 1024 / 1024)} MB.` };
    if (s.price.length > MAX_LISTING_PRICE || s.details.length > MAX_LISTING_DETAILS) return { ok: false, error: `Keep each price under ${MAX_LISTING_PRICE} and each detail under ${MAX_LISTING_DETAILS} characters.` };
    if (LINK_PATTERN.test(s.price) || LINK_PATTERN.test(s.details)) return { ok: false, error: "Links aren't allowed here." };
    items.push({ photo: s.photo, price: s.price, details: s.details, status: normaliseListingStatus(s.status) });
  }
  if (opts.existing + items.length > MAX_LISTINGS) return { ok: false, error: `Up to ${MAX_LISTINGS} listings in total.` };
  return { ok: true, items };
}

/** Validate the single uploaded schedule file (same types/size as a menu). */
export function checkScheduleFile(file: { type: string; size: number } | null): string | null {
  if (!file) return null;
  if (!MENU_TYPES.includes(file.type)) return "A schedule must be a PDF or a JPG, PNG or WebP image.";
  if (file.size > MAX_MENU_BYTES) return `The schedule must be under ${Math.round(MAX_MENU_BYTES / 1024 / 1024)} MB.`;
  return null;
}

type PhotoLike = { type: string; size: number };

/**
 * New pairs from the upload slots. A pair counts only with both halves; half a
 * pair is an error. Pure: the caller checks the category and the attestation.
 */
export function pickBeforeAfter<F extends PhotoLike>(
  slots: Partial<Record<BeforeAfterField, F>>,
  opts: { existing: number; types: string[]; maxBytes: number },
): { ok: true; pairs: [F, F][] } | { ok: false; error: string } {
  const pairs: [F, F][] = [];
  for (const [b, a] of BEFORE_AFTER_FIELDS) {
    const before = slots[b];
    const after = slots[a];
    if (!before && !after) continue;
    if (!before || !after) return { ok: false, error: "Add both a before and an after photo for each pair." };
    pairs.push([before, after]);
  }
  if (opts.existing + pairs.length > MAX_BEFORE_AFTER) return { ok: false, error: `Up to ${MAX_BEFORE_AFTER} before & after pairs in total.` };
  for (const f of pairs.flat()) {
    if (!opts.types.includes(f.type)) return { ok: false, error: `Before & after photos must be JPG, PNG${opts.types.includes("image/heic") ? ", WebP or HEIC" : " or WebP"} images.` };
    if (f.size > opts.maxBytes) return { ok: false, error: `Each before & after photo must be under ${Math.round(opts.maxBytes / 1024 / 1024)} MB.` };
  }
  return { ok: true, pairs };
}

/** Every R2 key this site's own host may serve (and removal must delete). */
export function siteFileKeys(site: Pick<Site, "photos" | "video" | "beforeAfter" | "menu" | "schedule" | "listings">): string[] {
  return [...site.photos, ...(site.video ? [site.video] : []), ...(site.beforeAfter ?? []).flatMap((p) => [p.before, p.after]), ...(site.menu ?? []), ...(site.schedule ? [site.schedule] : []), ...(site.listings ?? []).map((l) => l.photo)];
}

const LIMITS = {
  businessName: 80,
  tagline: 120,
  about: 1200,
  phone: 24,
  email: 120,
  address: 160,
  city: 60,
  serviceArea: 160,
  hours: 400,
  offer: 160,
  insurance: 400,
  serviceName: 60,
  servicePrice: 24,
  testimonialName: 60,
  testimonialQuote: 300,
} as const;

/** Links in free text: scheme, www., or a bare domain with a path. */
const LINK_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|info|biz|xyz|site|page|link|ly|me|app)\b)/i;

export type FieldErrors = Record<string, string>;

// ---------------------------------------------------------------------------
// Social links (Facebook / Instagram): the only links an owner can add to a
// customer site besides the Google review link, and only on a host allowlist
// (so the footer icons can never become a redirect to anywhere else).

export type SocialKind = "facebook" | "instagram";
export const MAX_SOCIAL_CHARS = 200;
const SOCIAL_HOSTS: Record<SocialKind, readonly string[]> = {
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com", "fb.com"],
  instagram: ["instagram.com", "www.instagram.com"],
};
// Facebook endpoints that act (share, login, dialogs) rather than name a page.
const FACEBOOK_NOT_PAGES = new Set(["sharer", "sharer.php", "share", "share.php", "dialog", "login", "login.php", "l.php", "plugins", "tr", "ads", "help", "policies", "privacy", "recover", "r.php", "logout.php"]);
const INSTAGRAM_NOT_PROFILES = new Set(["p", "reel", "reels", "tv", "explore", "accounts", "stories", "direct", "about", "legal", "developer"]);

function socialError(kind: SocialKind): string {
  return kind === "facebook"
    ? "Enter your Facebook page address, like facebook.com/yourbusiness, or just the page name."
    : "Enter your Instagram handle, like @yourbusiness, or your instagram.com address.";
}

/**
 * A Facebook or Instagram link typed by the owner: a full address, or just a
 * page name / handle. Returns the normalised https URL, or null for empty.
 * Host allowlist, https only (http is upgraded), no userinfo or port, safe path
 * characters only, query and fragment dropped (except a numeric profile.php id).
 */
export function parseSocialLink(kind: SocialKind, raw: unknown): { ok: true; url: string | null } | { ok: false; error: string } {
  const bad = { ok: false as const, error: socialError(kind) };
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return { ok: true, url: null };
  if (s.length > MAX_SOCIAL_CHARS) return { ok: false, error: `Keep it under ${MAX_SOCIAL_CHARS} characters.` };
  if (/[\s<>"'`\\]/.test(s)) return bad;

  const hosts = SOCIAL_HOSTS[kind];
  let rest = s;
  let hostGiven = false;
  if (/^https?:\/\//i.test(s)) {
    rest = s.replace(/^https?:\/\//i, "");
    hostGiven = true;
  } else if (s.startsWith("//") || s.includes(":")) {
    return bad; // javascript:, mailto:, protocol-relative, host:port
  } else {
    if (rest.startsWith("@")) rest = rest.slice(1);
    const first = rest.split(/[/?#]/)[0]!.toLowerCase();
    // "facebook.com/x" or "evil.com/x" carry a host; "john.smith" and "pages/Name/1" don't.
    hostGiven = hosts.includes(first) || (first.includes(".") && /[/?#]/.test(rest));
  }

  let pathAndMore = rest;
  if (hostGiven) {
    const cut = rest.search(/[/?#]/);
    const authority = cut === -1 ? rest : rest.slice(0, cut);
    pathAndMore = cut === -1 ? "" : rest.slice(cut);
    if (authority.includes("@") || authority.includes(":") || !hosts.includes(authority.toLowerCase())) return bad; // userinfo, port, other host
  }

  const q = pathAndMore.search(/[?#]/);
  const pathPart = q === -1 ? pathAndMore : pathAndMore.slice(0, q);
  const query = q !== -1 && pathAndMore[q] === "?" ? pathAndMore.slice(q + 1).split("#")[0]! : "";
  const segments = pathPart.split("/").filter(Boolean);
  if (!segments.length) return bad;
  for (const seg of segments) {
    if (seg === "." || seg === ".." || !/^(?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2})+$/.test(seg)) return bad;
  }

  if (kind === "instagram") {
    const handle = segments[0]!;
    if (segments.length > 1 || !/^[A-Za-z0-9._]{1,30}$/.test(handle) || INSTAGRAM_NOT_PROFILES.has(handle.toLowerCase())) return bad;
    return { ok: true, url: `https://www.instagram.com/${handle}/` };
  }
  if (FACEBOOK_NOT_PAGES.has(segments[0]!.toLowerCase())) return bad;
  let path = segments.join("/");
  if (segments.length === 1 && segments[0]!.toLowerCase() === "profile.php") {
    const id = /(?:^|&)id=(\d{1,20})(?:&|$)/.exec(query)?.[1];
    if (!id) return bad;
    path = `profile.php?id=${id}`;
  }
  const url = `https://www.facebook.com/${path}`;
  return url.length > MAX_SOCIAL_CHARS ? { ok: false, error: `Keep it under ${MAX_SOCIAL_CHARS} characters.` } : { ok: true, url };
}

/** The social links a site shows, in footer order. Empty for older records. */
export function socialLinksOf(site: Pick<SiteContent, "facebookUrl" | "instagramUrl">): { kind: SocialKind; label: string; url: string }[] {
  return [
    ...(site.facebookUrl ? [{ kind: "facebook" as const, label: "Facebook", url: site.facebookUrl }] : []),
    ...(site.instagramUrl ? [{ kind: "instagram" as const, label: "Instagram", url: site.instagramUrl }] : []),
  ];
}

/** Length and no-links rule for one free-text field; null when fine. */
function fieldProblem(k: keyof typeof LIMITS, v: string): string | null {
  if (v.length > LIMITS[k]) return `Keep it under ${LIMITS[k]} characters.`;
  if (v && LINK_PATTERN.test(v) && k !== "email") return "Links aren't allowed here.";
  return null;
}

export type OfferPayment = "advault" | "credit";
export type InternalOffer = { offer: string; payment: OfferPayment; ref: string };

/**
 * Body of POST /api/internal/sites/<slug>/offer (AdVault's offer combo). The
 * offer gets exactly the edit form's rules (length, no links); it must be
 * non-empty, since the combo puts an offer ON the site. `ref` is AdVault's
 * purchase id, the idempotency key.
 */
export function parseInternalOffer(body: unknown): { ok: true; value: InternalOffer } | { ok: false; error: string } {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const offer = text(b.offer);
  if (!offer) return { ok: false, error: "offer: Required." };
  const problem = fieldProblem("offer", offer);
  if (problem) return { ok: false, error: `offer: ${problem}` };
  if (b.payment !== "advault" && b.payment !== "credit") return { ok: false, error: "payment: Must be advault or credit." };
  const ref = typeof b.ref === "string" ? b.ref.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(ref)) return { ok: false, error: "ref: 1-100 letters, digits, - or _." };
  return { ok: true, value: { offer, payment: b.payment, ref } };
}

function text(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
}

/**
 * "Lawn mowing - $35" / "Spring cleanup — from $149" / "Hedge trimming".
 * One service per line; the price is whatever follows the last dash.
 */
export function parseServices(raw: string): Service[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_SERVICES)
    .map((line) => {
      const m = line.match(/^(.*?)\s+[-–—:]\s+(.+)$/);
      return m ? { name: m[1]!.trim(), price: m[2]!.trim() } : { name: line, price: null };
    });
}

export function servicesToText(services: Service[] | undefined): string {
  // Sites saved before this field existed (and some AdVault-made ones) have no
  // services list at all; the edit page crashed on them (2026-11-20).
  services = services ?? [];
  return services.map((s) => (s.price ? `${s.name} - ${s.price}` : s.name)).join("\n");
}

/**
 * One testimonial per line, "Name — what they said". A line with no separator
 * is taken as an unattributed quote. Caps at MAX_TESTIMONIALS.
 */
export function parseTestimonials(raw: string): Testimonial[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_TESTIMONIALS)
    .map((line) => {
      const m = line.match(/^(.*?)\s+[-–—:]\s+(.+)$/);
      return m ? { name: m[1]!.trim(), quote: m[2]!.trim() } : { name: "", quote: line };
    });
}

export function testimonialsToText(testimonials: Testimonial[] | undefined): string {
  // Sites saved before this field existed (and some AdVault-made ones) have no
  // testimonials list at all; the edit page crashed on them (2026-11-20).
  testimonials = testimonials ?? [];
  return testimonials.map((t) => (t.name ? `${t.name} — ${t.quote}` : t.quote)).join("\n");
}

/**
 * Validate a visitor's review submission (the public "Leave a review" form).
 * Facts only: no links, length-capped, 1-5 whole-star rating. The caller does
 * the rate-limiting and honeypot; this just shapes and checks the content.
 */
export function parseReviewSubmission(
  fields: Record<string, unknown>,
): { ok: true; value: { name: string; rating: number; text: string } } | { ok: false; error: string } {
  const name = text(fields.name);
  const textBody = text(fields.text);
  const rating = Number(text(fields.rating));
  if (!name) return { ok: false, error: "Add your name." };
  if (name.length > MAX_REVIEW_NAME) return { ok: false, error: `Keep your name under ${MAX_REVIEW_NAME} characters.` };
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, error: "Pick a rating from 1 to 5 stars." };
  if (!textBody) return { ok: false, error: "Write a short review." };
  if (textBody.length > MAX_REVIEW_TEXT) return { ok: false, error: `Keep your review under ${MAX_REVIEW_TEXT} characters.` };
  if (LINK_PATTERN.test(name) || LINK_PATTERN.test(textBody)) return { ok: false, error: "Links aren't allowed." };
  return { ok: true, value: { name, rating, text: textBody } };
}

/** Count and (one-decimal) average rating of the approved reviews. */
export function reviewStats(reviews: Review[]): { count: number; average: number } {
  if (reviews.length === 0) return { count: 0, average: 0 };
  const sum = reviews.reduce((n, r) => n + r.rating, 0);
  return { count: reviews.length, average: Math.round((sum / reviews.length) * 10) / 10 };
}

/**
 * Extra locations, one per line: "Name | Address | Phone". The name is
 * optional ("Address | Phone" works); lines without both an address and a
 * phone are dropped. Caps at MAX_LOCATIONS.
 */
export function parseLocations(raw: string): Location[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_LOCATIONS)
    .map((line) => {
      const parts = line.split("|").map((p) => p.trim());
      if (parts.length >= 3) return { name: parts[0]!, address: parts[1]!, phone: parts.slice(2).join(" ").trim() };
      if (parts.length === 2) return { name: "", address: parts[0]!, phone: parts[1]! };
      return { name: "", address: parts[0] ?? "", phone: "" };
    })
    .filter((l) => l.address && l.phone);
}

export function locationsToText(locations: Location[] | undefined): string {
  // Sites saved before this field existed (and some AdVault-made ones) have no
  // locations list at all; the edit page crashed on them (2026-11-20).
  locations = locations ?? [];
  return locations.map((l) => [l.name, l.address, l.phone].filter(Boolean).join(" | ")).join("\n");
}

/** Validate form fields into SiteContent, or field-level errors. */
export function parseContent(
  fields: Record<string, unknown>,
  region?: "IN",
): { ok: true; value: SiteContent } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const get = (k: string) => text(fields[k]);

  const businessName = get("businessName");
  const category = get("category") as CategoryKey;
  const tagline = get("tagline");
  const about = get("about");
  const phone = get("phone");
  const email = get("email");
  const address = get("address");
  const city = get("city");
  const serviceArea = get("serviceArea");
  const hours = get("hours");
  const offer = get("offer");
  const insurance = get("insurance");
  const services = parseServices(get("services"));
  const testimonials = parseTestimonials(get("testimonials"));
  const locations = parseLocations(get("locations"));
  const team = parseTeam(get("team"));
  const faq = parseFaq(get("faq"));

  const required: [string, string][] = [
    ["businessName", businessName],
    ["phone", phone],
  ];
  for (const [k, v] of required) if (!v) errors[k] = "Required.";
  // Town or city locates the business; a street address does the same job, so
  // it's only required when no address is given.
  if (!city && !address) errors.city = "Add a town or city, or a street address.";
  if (!(category in CATEGORIES)) errors.category = "Pick a business type.";

  const lengths: [keyof typeof LIMITS, string][] = [
    ["businessName", businessName],
    ["tagline", tagline],
    ["about", about],
    ["phone", phone],
    ["email", email],
    ["address", address],
    ["city", city],
    ["serviceArea", serviceArea],
    ["hours", hours],
    ["offer", offer],
    ["insurance", insurance],
  ];
  for (const [k, v] of lengths) {
    const problem = fieldProblem(k, v);
    if (problem) errors[k] = problem;
  }
  for (const s of services) {
    if (s.name.length > LIMITS.serviceName || (s.price?.length ?? 0) > LIMITS.servicePrice) {
      errors.services = `Keep each service under ${LIMITS.serviceName} characters and each price under ${LIMITS.servicePrice}.`;
    } else if (LINK_PATTERN.test(s.name) || (s.price && LINK_PATTERN.test(s.price))) {
      errors.services = "Links aren't allowed here.";
    }
  }
  for (const t of testimonials) {
    if (t.name.length > LIMITS.testimonialName || t.quote.length > LIMITS.testimonialQuote) {
      errors.testimonials = `Keep each name under ${LIMITS.testimonialName} and each quote under ${LIMITS.testimonialQuote} characters.`;
    } else if (LINK_PATTERN.test(t.name) || LINK_PATTERN.test(t.quote)) {
      errors.testimonials = "Links aren't allowed here.";
    }
  }
  for (const m of team) {
    if (m.name.length > MAX_TEAM_NAME || m.role.length > MAX_TEAM_ROLE) {
      errors.team = `Keep each name under ${MAX_TEAM_NAME} and each role under ${MAX_TEAM_ROLE} characters.`;
    } else if (LINK_PATTERN.test(m.name) || LINK_PATTERN.test(m.role)) {
      errors.team = "Links aren't allowed here.";
    }
  }
  for (const f of faq) {
    if (f.q.length > MAX_FAQ_Q || f.a.length > MAX_FAQ_A) {
      errors.faq = `Keep each question under ${MAX_FAQ_Q} and each answer under ${MAX_FAQ_A} characters.`;
    } else if (LINK_PATTERN.test(f.q) || LINK_PATTERN.test(f.a)) {
      errors.faq = "Links aren't allowed here.";
    }
  }
  for (const loc of locations) {
    const d = loc.phone.replace(/\D/g, "");
    if (loc.name.length > MAX_LOCATION_NAME || loc.address.length > MAX_LOCATION_ADDRESS) {
      errors.locations = `Keep each location's name under ${MAX_LOCATION_NAME} and address under ${MAX_LOCATION_ADDRESS} characters.`;
    } else if (d.length < 7 || d.length > 15 || /[^\d\s()+.-]/.test(loc.phone)) {
      errors.locations = `Give each location a valid phone, like ${phoneExample(region)}.`;
    } else if (LINK_PATTERN.test(loc.name) || LINK_PATTERN.test(loc.address)) {
      errors.locations = "Links aren't allowed here.";
    }
  }

  const digits = phone.replace(/\D/g, "");
  if (phone && (digits.length < 7 || digits.length > 15 || /[^\d\s()+.-]/.test(phone))) {
    errors.phone = `Enter a phone number, like ${phoneExample(region)}.`;
  }
  const fb = parseSocialLink("facebook", fields.facebookUrl);
  if (!fb.ok) errors.facebookUrl = fb.error;
  const ig = parseSocialLink("instagram", fields.instagramUrl);
  if (!ig.ok) errors.instagramUrl = ig.error;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      businessName,
      category,
      tagline,
      about,
      phone,
      email: email || null,
      address: address || null,
      city,
      serviceArea: serviceArea || null,
      hours: hours || null,
      services,
      testimonials,
      locations,
      offer: offer || null,
      template: asTemplate(get("template")),
      brandColor: get("customColor") === "1" ? asBrandColor(get("brandColor")) : null,
      heroPhoto: get("heroPhoto") !== "no",
      insurance: insurance || null,
      team,
      faq,
      facebookUrl: fb.ok ? fb.url : null,
      instagramUrl: ig.ok ? ig.url : null,
    },
  };
}

/** A policy override can be long (a full page of text), but not unbounded. */
export const MAX_POLICY_CHARS = 20000;
const POLICY_FIELD_KINDS: PolicyKind[] = ["privacy", "accessibility", "cookies", "terms"];

/**
 * Read the four policy-page textareas (`policy_<kind>`) from the edit form.
 * The owner either leaves the generated text as-is or edits it; `oldDefaults`
 * is the exact default text that was prefilled (built from the pre-save site),
 * so a submission equal to it — or empty — means "unchanged, keep using the
 * default" and stores nothing. Only genuine edits are stored as overrides, so
 * default pages keep tracking the business's details and template improvements.
 * Policy text may legitimately name the site's own URL, so the no-links rule is
 * not applied here; the renderer escapes everything, so it can't become a link.
 */
export function parsePolicies(
  fields: Record<string, unknown>,
  oldDefaults: Record<PolicyKind, string>,
): { value: Partial<Record<PolicyKind, string>>; errors: FieldErrors } {
  const value: Partial<Record<PolicyKind, string>> = {};
  const errors: FieldErrors = {};
  for (const kind of POLICY_FIELD_KINDS) {
    const submitted = text(fields[`policy_${kind}`]);
    if (!submitted || submitted === text(oldDefaults[kind])) continue;
    if (submitted.length > MAX_POLICY_CHARS) {
      errors[`policy_${kind}`] = `Keep this page under ${MAX_POLICY_CHARS.toLocaleString()} characters.`;
      continue;
    }
    value[kind] = submitted;
  }
  return { value, errors };
}

/** Headline when the business left the tagline blank. Facts only. */
export function headline(site: SiteContent): string {
  if (site.tagline) return site.tagline;
  const label = CATEGORIES[site.category].label.toLowerCase();
  if (site.category === "other") return site.city ? `Serving ${site.city}` : "";
  return site.city ? `${capitalize(label)} in ${site.city}` : capitalize(label);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
