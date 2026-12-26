# SiteVault in India, paid only through Google Play billing: plan (2026-12-25)

Read-only research. Repo read: `<local>/sitevault` (HEAD b2a4406), `prepvault`, `advault-india-plan`. Nothing modified. Items marked **UNVERIFIED** came from memory or a single secondary source.

## Verdict
**Feasible, about 15-19 working days, no legal blocker found.** Everything hinges on three things: (a) Play accepting a "publish your website for a year" pass as an in-app digital good (likely yes, section 4), (b) a new Android build with the Billing library plus Play Console products (owner), (c) a Cloudflare Worker re-implementation of PrepVault's Node Play code. PrepVault's own flow is still unproven end to end, so SiteVault should not start until PrepVault gets one real India purchase and refund test through.

## 1. What is US-only today (evidence)

| Area | Today | Where | India change |
|---|---|---|---|
| Phone validation | 7-15 digits, hint text "like (201) 555-0100" | `web/src/site.ts` ~L792-804 (main + extra locations) | Accept +91 / 10-digit mobiles; change hint text. Small. |
| One site per phone | Key `phone:<digits>`; only a leading US "1" is stripped (11 digits starting 1) | `web/src/util.ts` `phoneIdentity` L29; rule comment `web/src/index.ts` ~L2667 | An Indian 10-digit number and "+91 ..." of the same number would be two identities; normalise +91/0 prefix. A US "1"+10 digit rule must not eat Indian numbers starting with 1 (they cannot, Indian mobiles start 6-9, but add a country check). Small. |
| tel/sms links | 10 digits get `+1` prepended | `util.ts` `telHref` L42 | Wrong for India (a 10-digit Indian number would dial +1). Must add country (from the site's country field or +91 prefix). **Real bug risk, fix first.** |
| Address / state / PIN | Free text `address` + `city` only; no state or ZIP fields. JSON-LD has no postalCode/addressCountry | `site.ts` L39-50 area, `render.ts` ~L544 | Works as is. Optional: add `addressCountry: IN` to JSON-LD. Maps link built from the free text (`util.ts mapsHref`), fine. |
| Currency | USD only; Stripe prices; `DOLLARS` constant | `web/src/billing.ts` L73, `stripe.ts`; copy in `pages.ts` | Play shows INR itself; keep Stripe path untouched. Pricing copy must be region-switched. |
| Hours | Free text, US example "Monday: 9:00 am - 5:00 pm" | `site.ts` L66-72 | Works. Change example for India, optional. |
| Time zone | Only the booking/lead feature: 6 US zones + state to zone map | `web/src/leads.ts` L58-80, `Intl` L231-235 | Add `Asia/Kolkata`; map "state" has no India entries. Needed for online booking and call-me-back hours. Small. |
| Templates | 10 templates, facts-only, no web fonts, system fonts | `web/src/templates.ts`; categories in `site.ts` L30-60 | Category list is US-flavoured (e.g. realestate, fitness); add India-common ones later (kirana, tailor, salon). Templates themselves are locale-free. Devanagari text renders via system fonts (**UNVERIFIED on low-end phones**). |
| Slugs / addresses | `slugify` strips everything but a-z0-9 (NFKD) | `util.ts` L14-26 | A Hindi-only business name yields an empty slug; address picker defaults (`address.ts`) must handle that. Needs a fallback (name-type-town in Latin, or ask for a Latin name). Small but easy to miss. |
| Hindi / i18n | None. Every page is `<html lang="en">`, strings inline in `pages.ts` (2,259 lines), `render.ts`, `help.ts`, `leads-pages.ts`; dates formatted `en-US` | `pages.ts` L111, L566; `render.ts` L851+; `pwa.ts` L17 | Full Hindi UI is a large job (not in scope for the Play-billing launch). India v1 = English UI; owners can already type Hindi content (**verify**). Customer-site labels ("Request a quote", "Call") stay English unless localised, which matters for Indian shop visitors, medium. |
| Legal pages | Privacy and Terms say LLC, New Jersey, governing law NJ, Stripe, children under 13 | `pages.ts` ~L2112-2186 | India addendum needed (DPDP, grievance officer, Play as payment processor, INR/GST wording). See section 4. |
| App mode | Payments hidden when `?source=twa` / `android-app://` referrer / `sv_app` cookie; checkout + portal return `appPaymentsBlocked` | `web/src/app.ts`, `index.ts` L281-290, L559 | Keep for US. Add "India in app" exception that shows Play plans. |
| Android project | TWA, package `com.threepandalabs.sitevault`, v1.0.0; **no Billing library** (PrepVault has `com.google.androidbrowserhelper:billing:1.2.0`) | `android/app/build.gradle` L24-61 | Add the dependency + billing permission, bump version. |

## 2. Play products for India

**Recommendation: yearly one-time pass first (not a subscription).**
- It matches SiteVault's existing model exactly: billing state already has `paidUntil`, 14-day grace, then a paused page, never deleted (`billing.ts` L16, L31, L113-174). A Play purchase just sets `paidUntil = max(now, paidUntil) + 365 days`, like `ADVAULT_INCLUDED_DAYS` does today (`billing.ts` L121). PrepVault does the same with `PLAY_PRODUCTS` days (`prepvault/api/src/lib/billing/playPurchases.ts`).
- No auto-renew means no mandate failures, no RTDN/Pub-Sub, no subscription state machine in a KV-only Worker.
- Cost: renewal is manual. Mitigate with an in-app "Renew for a year" button from 30 days before expiry and a push/email reminder (mailer exists; `help.ts`/accounts have no reminder emails yet).
- Later (v2): add a real Play subscription if renewal drop-off is high. Subscription fee class is cheaper (15% / 10% under new structure), see section 2.

**Products (suggested):** `sv_in_basic_1y`, `sv_in_pro_1y` (Pro = stats; same two tiers as the US page). Skip credits packs in India v1 (offer credits are an AdVault-adjacent feature, section 3). Play one-time products must be consumed/acknowledged before they can be bought again: **check how PrepVault consumes**, it tests `consumptionState` (`playPurchases.ts` L23) but I did not confirm it consumes after grant. Acknowledge within 3 days or Play auto-refunds (**UNVERIFIED detail, standard Play rule**).

**Lifecycle in SiteVault**
1. Owner builds free (build is already free; pay to publish).
2. In the Android app, India: "Publish for a year" calls the Digital Goods API (`getDigitalGoodsService("https://play.google.com/billing")`, same as `prepvault/app/src/lib/play.ts`), Play sheet, then `POST /api/billing/play/verify {productId, purchaseToken}`.
3. Worker calls the Play Developer API (`purchases/products/get`), checks `purchaseState`, `regionCode == IN`, not already used, then publishes and sets `paidUntil`. Store `purchaseToken -> slug` in KV (idempotent, the reverse index is needed for refunds).
4. Renew = buy again; extends `paidUntil`. Expiry = existing 14-day grace then paused page.
5. Refund sync: hourly cron voided-purchases call, pause or shorten `paidUntil` on a voided token (PrepVault `jobs/playSyncCli.ts`; SiteVault already has a Worker cron in `wrangler.jsonc` for backup, add a trigger).
6. Upgrade Basic to Pro in India: simplest is "buy Pro for a year, remaining Basic time is forfeited"; prorating is v2.

**Worker problem:** PrepVault's Play client is Node (`prepvault/api/src/lib/billing/play.ts`). SiteVault is a plain Worker with KV and no Node. Needs a service-account OAuth JWT (RS256 via WebCrypto) and `fetch` to `androidpublisher.googleapis.com`; fine, about 1-2 days, but it is a rewrite, not a copy. The service-account key goes in a Worker secret (owner provisions, never in git).

**Price (suggested, owner decides): Basic Rs 799/yr, Pro Rs 1,499/yr, Play price is GST-inclusive.**
- US is Basic $49 / Pro $89, festive $29 / $59 (`billing.ts` L73). Mechanically converting ($49 at about Rs 94 per US$ per the advault plan = about Rs 4,600) would be far above Indian local-business willingness to pay (**UNVERIFIED, no competitor price research done**).
- Math at Rs 799: ex-18%-GST = Rs 677; Play fee 15% (the fee after removing GST, same assumption as `advault-india-plan/docs/india-play-billing-plan.md` section A.3, **UNVERIFIED**) = Rs 102; net about Rs 575, about US$6.1 before payout FX. Our cost to serve a one-page site is near zero (Workers, KV, R2), so any positive net is profit. At Rs 1,499: ex-GST 1,270, fee 191, net about 1,079 (about US$11.5).
- If Google's alternative billing exists for India it only lowers the fee by 4 points and needs PCI certification (**advault plan fact check row 2**); not worth it.
- Festive/intro: skip in India v1; Play promo codes exist for testers.
- Allowed price points in Play Console may force rounding (Rs 799 and Rs 1,499 should be allowed; **verify in Console**).

**Fee rules checked today (2026-12-25):**
- Play fees page (https://support.google.com/googleplay/android-developer/answer/112622): "remaining markets" still 15% on first $1M and 15% on auto-renewing subscriptions; the new structure (10%/15%/20% plus 5% billing fee) is rolling out by region; "India: alternative billing fee is the applicable Play fee minus 4%". Page has no date.
- A news search suggests India is last in the rollout (later than the US/EEA/UK June 2026 and AU/JP/KR dates), around September 2027 (**UNVERIFIED secondary reports, Google page snippet did not list India**). So assume 15% for now, and re-check before launch because a 5% billing fee could apply later.
- 18% GST in India is collected by Google on Play sales to Indian users and passed to the government (**from `advault-india-plan` fact check, VERIFIED there; not re-checked today**). Whether our payout shows GST-exclusive revenue and any GST registration duty for the LLC is **UNVERIFIED: ask a tax adviser**.

## 3. AdVault link: hide for Indian users
AdVault is not approved for India. Hide, for any India Play user, and ideally for any site whose owner account is in India:
- The "$10 AdVault-made site" path and the whole `source=advault` plan (`billing.ts` `ADVAULT_INCLUDED_DAYS`, `PRO_ADVAULT`, `advaultSetup`; internal routes `/api/internal/sites*` in `index.ts` L24-37 need no change but must reject India accounts).
- Combo (site offer + AdVault ad, $12) and offer credits: `credit` appears in `pages.ts` (8), `index.ts` (27), `billing.ts` (30), `help.ts` (5). The "Offers/credits" section and the "Change special uses 1 credit" copy (`pages.ts` L671).
- Edit-page AdVault card, "Make me a website" entrypoints, "Sign in with AdVault" fallback (`signin.ts`; `accounts.ts` has 99 AdVault mentions), and the shared referral/ambassador links to AdVault `/dashboard/refer` (`referral.ts`, `accounts.ts`).
- FAQ/help text that sells AdVault (`help.ts`, 11 mentions) and home page mention (`home.ts`, 1).
- Approach: one server flag `region = IN`, derive from the Play verify `regionCode` (stored on the account) plus the Digital Goods currency (INR); wrap each AdVault block in a helper like the existing `webOnly()` (used at `index.ts` L481). **Audit every variant** per the org rule: grep `AdVault` and `credit` across all five files above, not just these.
- The shared-account store lives in AdVault's DB (`users.signup_app`, sitevault #38): Indian SiteVault-only users become AdVault account rows. Confirm that does not itself count as "AdVault in India" (flag for owner).

## 4. Policy and legal
**Does a shop website count as an in-app digital good?** Probably yes, if it is bought and managed in the app.
- Google Payments policy (https://support.google.com/googleplay/android-developer/answer/10281818, fetched 2026-12-25) requires Play billing for: digital items, subscription services, "App functionality or content", and **"Cloud software and services (for example, data storage or productivity software)"**. Physical goods/services are exempt.
- A hosted website with editing tools, stats and hosting for a year is most naturally "cloud software and services". Selling it in the app but charging on the web (Stripe link/button in the app) would breach the policy, which matches the org's existing rule (app hides payments).
- Google's FAQ (answer/12370703, via search snippet; **UNVERIFIED, not fetched**) says digital services that "can only be consumed outside a Play-distributed app" don't require Play billing; the US route stays web-only for that reason. The shop sites themselves are consumed on the web, but the owner's publish tool is in the app, so do not rely on this exemption in India.
- Not exempt: the shop's physical goods/services are not what we sell (we sell the website); **UNVERIFIED** whether reviewers see a TWA that loads web pages as "app functionality". Risk is low-medium; mitigate by describing it as a subscription-style service in the listing and having the Play sheet as the only pay path in India.
- Keep India copy showing price, period, renewal-not-automatic, and refund path.

**India law (UNVERIFIED, from general knowledge, get a lawyer before launch):**
- DPDP Act 2023 + Rules 2025: SiteVault collects owner email, phone, name and visitor requests (quote, call-back, booking, reviews). We are a data fiduciary (or processor for the shop). Need: consent notice in English (Hindi/8th Schedule languages are required for notices once enforced), purpose limitation, data deletion/withdrawal, breach reporting, children's data rule, contact/grievance channel. Phased commencement: believe main duties start about 18 months after Nov 2025 notification (about mid-2027), so the launch window precedes strict enforcement but build it in now. Cross-border transfer is allowed except to government-restricted countries. Update the privacy page (org rule: any stored-data change updates it in the same PR).
- IT Act s.79 and IT (Intermediary Guidelines) Rules 2021: we host third-party content (the shop's text and photos, plus visitor reviews), so we are an intermediary. Need published terms prohibiting unlawful content, a named grievance officer and contact, a takedown process (acknowledge in 24 h, resolve in 15 days; act on a court or government order within 36 h; **numbers UNVERIFIED**). SiteVault already has admin takedown (`ADMIN_TOKEN`, `index.ts` L31, L952-960) and a facts-only, no-links guardrail, which helps; but there is no public "report this site" form and no grievance officer page. A US-based grievance officer is acceptable only if allowed; whether the officer must be resident in India applies to significant social media intermediaries (**UNVERIFIED**). The hard rule applies: the grievance contact must be the public 3pandas@ address, never a founder name or address.
- Other: no GST registration decision for the LLC (adviser); Terms need India consumer wording, governing law can stay NJ but Indian consumer law may override (**UNVERIFIED**).

## 5. Work estimate, blockers, owner's part

**Days (one dev, includes tests and review; Hindi UI excluded):**
| Item | Days |
|---|---|
| Worker Play client (JWT, products.get, acknowledge/consume), verify route, KV token index, region check, `paidUntil` extend | 3 |
| Voided-purchase cron sync + refund handling | 1.5 |
| In-app UI: PlayPlans component (copy from PrepVault `PlayPlans.tsx`/`play.ts`) in the account/edit pages, India vs US gating next to `app.ts` | 2.5 |
| India region flag + hide AdVault/credits/combo/referral (5 files, audit) | 2.5 |
| Phone/telHref/identity/timezone/slug fixes, India examples | 1.5 |
| Android: add billing lib, permission, bump version, build AAB, Play Console listing for India | 1.5 |
| Legal pages: India addendum, grievance contact, report-a-site form, DPDP notice | 2.5 |
| Testing with real Play sandbox purchase and refund, docs, admin metric row | 2 |
| **Total** | **about 17 (range 15-19)** |
Not included: Hindi UI (about 8-12 more), custom domains, renewal reminders by email (about 1).

**Blockers / risks**
1. PrepVault Play flow unproven. Fix there first or SiteVault inherits unknown bugs (e.g., token reuse, consume, pending UPI state).
2. Worker rewrite of Play API (above).
3. App review: new billing permission build; possible reviewer question whether a website is a digital good. Keep US behavior unchanged.
4. `region == IN` detection mistakes could leak Stripe prices or Play prices to the wrong country; server must also reject Play purchases whose `regionCode` is not IN.
5. US-first rule: need the owner's written OK that "India via Play for SiteVault" is allowed (the 2026-12-25 memory update says yes per app, plan first).
6. Support load in Hindi (shop owners will contact in Hindi); no Hindi support channel planned.

**Owner must do (outside this repo):**
- Approve the plan and the Rs prices; confirm AdVault stays hidden in India.
- Play Console: create in-app products `sv_in_basic_1y`, `sv_in_pro_1y` with INR prices (GST-inclusive); enable India distribution for SiteVault; complete the payments profile/tax info for India (Google asks the LLC); submit the new build; Data safety form update; license-tester accounts.
- Google Cloud: create a service account, link it to Play Console (API access, "View financial data" + "Manage orders"), give the JSON key to a Worker secret.
- Tax adviser: GST/TDS/withholding questions on Play payouts (**UNVERIFIED**).
- Legal: approve DPDP/IT Rules text; choose the public grievance contact (3pandas@3pandalabs.com).
- Decide renewal style (one-time pass now, subscription later) and whether to open India before Hindi UI exists.

## Sources
- Play Payments policy: https://support.google.com/googleplay/android-developer/answer/10281818 (fetched 2026-12-25)
- Play service fees: https://support.google.com/googleplay/android-developer/answer/112622 (fetched 2026-12-25; no date shown)
- Payments FAQ: https://support.google.com/googleplay/android-developer/answer/12370703 (search snippet only)
- Fee rollout: https://support.google.com/googleplay/android-developer/answer/16954621 and news (Outlook Respawn, Digit); India date UNVERIFIED
- Internal: `<local>/advault-india-plan\docs\india-play-billing-plan.md`, `<local>/prepvault\api\src\lib\billing\playPurchases.ts`, `...\app\src\lib\play.ts`
