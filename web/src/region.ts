// India launch groundwork (docs/india-play-billing-plan.md, sections 1 and 3).
//
// DEFAULT OFF: nothing here changes behaviour until the INDIA_MODE env var is
// "on". When on, a request counts as Indian when Cloudflare says so
// (request.cf.country === "IN"), or when INDIA_COUNTRY_OVERRIDE says so (for
// testing; the override wins over the real country, so "US" turns India off).
//
// AdVault is not approved for India, so for Indian visitors every AdVault
// surface is hidden: pages mark them with advOnly() (HTML comments, no effect
// elsewhere) and the Worker's fetch wrapper (index.ts withIndiaMode) runs
// stripAdvault() on main-host HTML for an Indian request.

export type RegionEnv = { INDIA_MODE?: string; INDIA_COUNTRY_OVERRIDE?: string };

/** True only with INDIA_MODE=on AND the request is from India. Server side only; never trust a client header. */
export function isIndia(request: Request, env: RegionEnv): boolean {
  if (env.INDIA_MODE !== "on") return false;
  const override = (env.INDIA_COUNTRY_OVERRIDE ?? "").trim().toUpperCase();
  if (override) return override === "IN";
  const country = (request as Request & { cf?: { country?: string } }).cf?.country;
  return (country ?? "").toUpperCase() === "IN";
}

const ADV = ["<!--sv-adv-->", "<!--/sv-adv-->"] as const;

/** AdVault-related UI/text: removed for Indian visitors, just HTML comments elsewhere. Never nest. */
export function advOnly(s: string): string {
  return s ? `${ADV[0]}${s}${ADV[1]}` : "";
}

/** The page as an Indian visitor gets it: every advOnly() block removed, plus a backstop for AdVault links that missed their markers. */
export function stripAdvault(page: string): string {
  return page
    .replace(/<!--sv-adv-->[\s\S]*?<!--\/sv-adv-->/g, "")
    .replace(/<a\b[^>]*href="[^"]*(?:advault\.3pandalabs\.com|\/go\/advault)[^"]*"[^>]*>[\s\S]*?<\/a>/g, "");
}
