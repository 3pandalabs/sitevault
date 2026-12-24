# SiteVault: notes for Claude

10th 3PandaLabs product (2026-11-15). Instant one-page websites for local
businesses that have none. Born from AdVault, where a website became optional
(AdVault PR #76) and launch needs a link. Idea record: 3pandalabs/ideas
`ideas/sitevault.md`. Open decisions and next work: `TODO.md`.

## Shape

- **One Cloudflare Worker, no server** (`web/`); D1 only for visit stats (see Billing & stats). KV `SITES`
  holds `site:<slug>` JSON (metadata: status, source, createdAt), short-lived
  `rl:` rate-limit counters and `done:` handoffs (one-time: deleted on the first GET, since they carry the edit key). R2 `sitevault-photos` holds
  `sites/<slug>/<random>.<ext>` (random keys, so photos cache forever).
- **Customer sites: `<slug>.3pandasite.com`** (2026-11-15). Wildcard route `*.3pandasite.com/*` + a proxied `* AAAA 100::` DNS record (added by hand; wrangler can't). Photos/video are served from the site's own host. Apex and www redirect to the home page; old `/s/<slug>` links 301 to the subdomain.
- Main site `sitevault.3pandalabs.com` (custom_domain route, one first label:
  see the org's Cloudflare two-label cert rule). Customer sites are served at
  `/s/<slug>` until the separate customer-site domain exists; then set
  `SITES_DOMAIN` and add the wildcard route. The code already routes
  `<slug>.<SITES_DOMAIN>`.
- **Customer sites must NOT live on 3pandalabs.com subdomains**: one abusive
  site would hurt the domain every org app uses, and two-label names aren't
  covered by free Universal SSL.

## Look

SiteVault's OWN pages use the org app chrome (same as AdVault): dark zinc,
blurred blobs + dot grid, `Site**Vault**` wordmark with the "by 3PandaLabs"
tag, rounded-xl buttons, the canonical footer ("© 3PandaLabs LLC, USA." /
"All rights reserved.", from 3pandalabs/brand). Register: sky + violet.
Customer sites are deliberately different: light, the business's own,
coloured per category.

**Brand consistency (2026-11-22, brand repo brand.md "Consistency rules"):**
own pages only, never customer sites. Footer adds the `Built by pandas. Loved
by people.` tagline line under the copyright row. The header "by 3PandaLabs"
tag is shown uppercase (`.brand .tag`, CSS only) and never hidden: on phones
it shrinks/wraps. Titles: home `SiteVault — A website for your business in 5
minutes | by 3PandaLabs`, others `<Page> — SiteVault`. Public pages (pass
`path` to `layout`: /, /new, /privacy, /terms, /contact) get og:* +
`twitter:card=summary_large_image`; `og:image` is `/og.png`, the brand
1200x630 card base64'd in `src/og-image.ts` (from brand `og/out/sitevault.png`).
`/apple-touch-icon.png` (180x180, `ICON_180_PNG` from `scripts/gen-icons.mjs`).
Tests: `test/worker.test.ts` "brand consistency".

**Customer-site templates (`src/templates.ts`, 2026-11-16):** the owner picks
one of 3 static layouts at build time (`site.template`, default `spotlight`):
`spotlight` (full-bleed photo hero), `split` (text panel + image), `editorial`
(centred, serif headings, image band). Still no JS, no web fonts, facts only —
the template only changes the hero layout, typography (`--head-font`) and
spacing; every section is shared. Per category, `themeFor` returns a **design-family token bundle** — not just colour but `headFont` (system serif/sans), `radius`, `btnRadius` (pill for beauty), `pad` (spacing density), `revealDur` (motion speed) and heading weight/spacing — emitted as CSS vars the shared CSS reads. Families: TRADE (bold/squared/snappy), BEAUTY (serif/soft/pill/airy/slow), FOOD (warm/editorial), CLINICAL (clean/crisp/airy), ACTIVE (bold/punchy), PREMIUM (serif/luxe), FRIENDLY (rounded/pill). **All 18 categories are tuned** (own palette + a family); `themeFor` keeps a brand-derived fallback only for a future category added without a bundle. The style-picker thumbnails take the category's colours; dark themes (e.g. barber/restaurant) are a possible later refinement. `themeFor(category, brand)` returns the
palette: `landscaping` is hand-tuned from the local-business blueprints, the
other 17 fall back to a light palette derived from the category's brand colour
(Phase 2 tunes each). `renderSite` dispatches on `asTemplate(site.template)`;
the builder shows a radio-card picker ("Website style"). The interactive parts
of the blueprints (calculators, sliders, booking drawers, live tickers) are
intentionally NOT built — they'd need JS and often fabricated data, both
against SiteVault's rules.

## One-click from AdVault

`POST /api/internal/sites`, bearer `INTERNAL_TOKEN` (Worker secret; same
value as advault-api `SITEVAULT_INTERNAL_TOKEN`). Same validation as the
public form, no attest field (attested in AdVault), no per-IP limit, 8 MB
photo limit. Replies `{ ok, slug, siteUrl, editUrl }`.

**Offer combo** (AdVault's $12 = $10 offer ad + the same offer on the site;
$10 if the site uses 1 SiteVault credit; always PAID in AdVault). Both
INTERNAL_TOKEN, both follow renames (`alias:` keys) like resolve:
- `GET /api/internal/sites/<slug>/offer-status` -> `{ ok, slug, offer, credits,
  billing: "on"|"off", siteState }` (AdVault quotes the combo from this).
- `POST /api/internal/sites/<slug>/offer` JSON `{ offer, payment: "advault"|"credit",
  ref }` -> `{ ok, slug, offer, credits, creditShort? }`. Offer validated by the
  edit form's rules (`parseInternalOffer`, site.ts), non-empty. "advault" spends
  nothing; "credit" follows `internalOfferSpend` (billing.ts): with 0 credits the
  offer is still set, `offer_credit_short` is logged and `creditShort: true`
  returned. Idempotent on `ref` (AdVault's purchase id): KV `offerref:<ref>`, 30
  days, a repeat replays the first result. Re-reads the site right before saving
  so a webhook write isn't clobbered.
- **$10 website fee (2026-11-15):** AdVault creates with form field `awaitingPayment=1` when it charges; the site is then `pending` (unpublished, plan pro) until `POST /api/internal/sites/<slug>/paid` `{ ref }` (AdVault's purchase id, idempotent via KV `paidref:<ref>`) applies `applyAdvaultPaid` (active, a year of Pro). The edit page sends an unpaid AdVault site back to AdVault ("Finish in AdVault"). Without the field (admins, at_cost) the site is live at once as before.
- **AdVault plan cover (2026-11-24):** `POST /api/internal/sites/<slug>/plan-cover` `{ until, ref }` keeps an AdVault-made site on Pro to the AdVault plan period end (advault `lib/sitePlanCover` pushes each period). Only moves forward, max 45 days ahead, 409 for an unpaid (`pending`) or SiteVault-made site. `planCoveredUntil` hides the renew button while the plan covers it (`planCovers`). Tests: `test/contact-cover.test.ts`, `test/billing.test.ts`.
- **Contact form (2026-11-24):** `POST /contact` (no script, Origin check, honeypot, 5 an hour per connection) is emailed by AdVault `POST /internal/sitevault/contact` (it holds the mailer token), Reply-To = the sender. Deploy advault-api first.
- **Ad video at launch (2026-11-16):** AdVault no longer sends the ad video on internal create; it sends it when the ad LAUNCHES (the reason to launch) via `POST /api/internal/sites/<slug>/video` (multipart `video`, MP4 ≤ 40 MB, INTERNAL_TOKEN, AdVault-made sites only, follows aliases). Replaces any earlier video and deletes the old file. It stays on the site afterwards.
- **The account's site, wherever it was built (2026-11-16):** `GET /api/internal/account-site?advaultUserId=&email=` (INTERNAL_TOKEN) -> `{ ok, slug, siteUrl, state, source, count }` for the site owned by the shared account (`acctadv:<id>`, else the same email; read-only via `findAccountForAdvault`, links nothing; renames followed), 404 `no_site`. AdVault uses it so a campaign can "Use my website" for a site built here. Internal create refuses a second site for that account with **409 `account_has_site`** `{ slug, siteUrl }` (checked before the phone; admins / `ownerAdmin=1` exempt). AdVault holds no edit link for such a site (the edit key exists only as a hash here); the owner edits it on SiteVault (sign in, My website). The offer combo (`offer-status` / `offer`) is slug-based with no source check, so it works for these sites. The launch video does NOT: `/video` stays AdVault-made sites only (409 `not_an_advault_site`; AdVault records the error and launch is unaffected), unchanged on purpose.
- **Before & after (2026-11-17):** internal create takes optional file fields `ba1Before`/`ba1After`/`ba2Before`/`ba2After` (JPEG/PNG/WebP, 8 MB each; `pickBeforeAfter`, site.ts). A pair counts only with both halves; half a pair = 400 `errors.beforeAfter`. Stored web-sized like photos as `site.beforeAfter: { before, after }[]` (R2 keys under `sites/<slug>/`, max 2); absent = none, so senders without the fields are unchanged. Rendered as a "Before & after" section after the gallery whenever pairs exist (AdVault already filtered by trade + attestation). The customer host serves them (`siteFileKeys`), removal deletes them, renames keep them. Edit page: untick a pair (`keepPair`) to remove it and its photos; owners add pairs there only for `BEFORE_AFTER_CATEGORIES` (site.ts, the ONE allowlist: trades, never health/cosmetic/body, food, retail or real estate) with the `baAttest` tick. Not on the builder (yet).
- **Admin "Delete it and make a new one" (2026-11-17):** `DELETE /api/internal/sites/<slug>?advaultUserId=&email=` (INTERNAL_TOKEN; AdVault calls it only for a user whose REAL role is admin, so admins can re-test the make-a-website flow). Unlike the ops takedown (which keeps a `removed` record so the slug is never reused) this deletes for good: photos, video and before & after files in R2, `site:`, every `alias:` pointing at it, the `phone:` and `nt:` index, the slug (and its old addresses) from `account.sites`, and its D1 visit rows, so the address, the phone and the account's one-website slot are all free. Follows aliases; idempotent (unknown = `{ ok, deleted: false }`); an ops takedown (`removed`) is left alone. Refuses another account's site (403 `not_your_site`; unowned sites only when `source = advault`) and a site with a renewing Stripe subscription (409 `has_subscription`, cancel first).
- The edit page's offer field links to AdVault: `advault.3pandalabs.com/dashboard?siteOffer=<slug>`
  for AdVault-made sites, AdVault's home ("Turn this offer into a video ad") otherwise.
- **Editor embedded in AdVault (2026-11-19, `src/embed.ts`):** AdVault's dashboard "Your website" page frames THIS edit page, so AdVault customers edit their AdVault-made site without leaving AdVault. `GET /edit/<slug>?embed=1` = the same builder and save handlers, minus SiteVault's header/nav/footer, the "Plan & billing" section, credit hints and the Pro upsell (AdVault covers AdVault-made sites); saves (JSON `next` and the no-JS 303) and review moderation come back to `?embed=1` (`&saved=1` shows "Saved"). Session only, AdVault-made sites only (`source = advault`), never a sign-in form (an expired session says "open Your website again" in AdVault). CSP `frame-ancestors https://advault.3pandalabs.com` on embed responses ONLY (`allowEmbedFraming`); every other page keeps `'none'`. The page posts `{type:"sitevault:height"}` / `{type:"sitevault:saved"}` to AdVault's origin only. **Sign-in handoff** `GET /embed/session?token=`: AdVault's API mints `<b64url payload>.<b64url HMAC-SHA256(INTERNAL_TOKEN, "sv-embed-v1." + payload)>`, payload `{ v:1, uid, email, slug, iat, exp, jti }`, life <= 60 s. Checked: signature, lifetime (<= 60 s, not from the future, not past exp), single use (KV `embedjti:<jti>`, 120 s; KV is eventually consistent, so this is best effort across data centres within the 60 s), the AdVault user's account (`findAccountForAdvault`) owns the AdVault-made site; then the normal `sv_session` cookie (unchanged: HttpOnly, Secure, SameSite=Lax; advault and sitevault are same-site under 3pandalabs.com, so it is sent inside the frame) and a 303 to the embed editor. HEAD never uses a token up. No new secret.
- **Builder embedded in AdVault: "AdVault create mode" (2026-11-19, `src/drafts.ts`, `src/embed.ts`):** AdVault's "Make me a website" frames the FULL builder (every option), pre-filled from the campaign, BEFORE the site exists. (1) AdVault `POST /api/internal/drafts` (INTERNAL_TOKEN, multipart like internal create: `campaignId`, `ownerAdvaultUserId`, `ownerEmail` (optional: AdVault test customers have none, see "Test customers" below), `ownerAdmin`, `awaitingPayment`, pre-fill text, `photos`, `ba*`, `video`) -> `{ draftId }`. Stored in **R2** `drafts/<id>/` (draft.json + web-sized media), not KV, because AdVault writes it from its server's Cloudflare location and the owner's browser reads it a second later from theirs (KV can lag 60 s; R2 is strongly consistent). Valid 1 hour (checked in code). (2) AdVault mints a **create token**: same format and life as the edit handoff but MAC prefix `sv-embed-create-v1.` and `purpose: "create"`, payload `{ v, purpose, uid, email, campaignId, draft, pay, iat, exp, jti }`; an edit token can't create and a create token can't edit. (3) `GET /embed/new?token=` checks signature, life, single use (`embedjti:`), that the draft is this uid's, this campaign's, same `pay`, and that the account has no website (admins excepted, 409 page otherwise); links the account (`accountForAdvault`), records it on the draft, sets `sv_session`, 303 to `/embed/new?draft=<id>`: the builder in embed chrome (no header/footer, no sign-up fields, no prices; AdVault's attest wording), draft photos shown to reorder/remove (`keepDraft`, served by session-gated `GET /embed/draft/<id>/<file>`), pairs to untick (`keepDraftPair`), draft video tick (`keepDraftVideo`). (4) `POST /api/embed/sites` (session + Origin + the draft's account) validates exactly like the public builder (facts only, no links, address, attest, uploads, `builderExtrasChecks`) and then calls **`createForAdvault`, the ONE AdVault create path shared with `/api/internal/sites`**: `source = advault`, owner linked, pending when `pay`, one site per account (409), one per phone. Kept draft media go through it as files, so they land under `sites/<slug>/` like internal create's; then the draft's media are deleted and `draft.result` `{ slug, siteUrl, editUrl, pending }` is saved (one site per draft). (5) `GET /embed/created?draft=` shows "Created" and posts `{type:"sitevault:created", slug, siteUrl, pending, draft}` to AdVault's origin only. (6) AdVault verifies server side with `GET /api/internal/drafts/<id>?advaultUserId=` (404 unless that uid's) before trusting the message, and stores the edit link like internal create. Every `/embed/*` and `/api/embed/sites` response (errors and the 500 page too) is framable by AdVault only. **Ops: add an R2 lifecycle rule deleting `drafts/` after 1 day** (`wrangler r2 bucket lifecycle add sitevault-photos drafts-expire drafts/ --expire-days 1`) so abandoned drafts are swept. Tests: `test/embed-create.test.ts`.

- **AdVault test customers: id-only accounts (2026-11-19, `advaultLinkEmail` / `idOnlyEmail`, accounts.ts):** AdVault test customers have a synthetic `*.invalid` email (or none). `accountForAdvault` / `findAccountForAdvault` NEVER find, merge or create by such an address: no real email = found or made by `acctadv:<advaultUserId>` alone, with the reserved `email` `advault-id:<uid>` (fails `emailProblem`, so no sign-up, sign-in or claim can reach it, and it never equals a real address). So test customers get the full builder (draft `email` = ""), the embedded editor (`/embed/session` by id) and quick-create sites owned by their own test account (admin delete works as for any owned site). All other checks unchanged (token purpose, 60 s single use, draft bound to uid/campaign/pay, one site per account, admins exempt). The embed builder says "Saved to this AdVault account." and `/account` shows "an AdVault test customer" instead of the reserved key. Tests: `test/embed-create.test.ts` "test customers".

- **One-tap sign-in with AdVault (2026-11-20, `src/signin.ts`):** a signed-in person follows a link to the other app and arrives signed in to the same account. Token `<b64url payload>.<b64url HMAC-SHA256(INTERNAL_TOKEN, "3pl-signin-v1." + payload)>`, payload `{ v:1, purpose, uid, email, iat, exp, nonce }`, 60 s, single use; its own MAC prefix AND purpose, so the embed editor/create tokens can never sign anyone in and one direction's token is refused by the other. **To AdVault:** the signed-in header "Video ads" and the home "Make a YouTube ad" link to `GET /go/advault?to=/dashboard`, which mints `purpose: "signin-advault"` for a linked account (`advaultUserId`) and 302s to `https://advault.3pandalabs.com/auth/handoff?t=&to=`; AdVault checks it (MAC, purpose, life, nonce in its DB, user exists/not deleted, email matches, not admin/test customer) and issues its normal session. Not signed in, unlinked, id-only test account, admin, HEAD or no INTERNAL_TOKEN = a plain redirect to the AdVault page (normal sign-in there). **From AdVault:** `GET /auth/handoff?t=&to=` checks `purpose: "signin-sitevault"` (minted by AdVault `POST /auth/sitevault-handoff`), single use (KV `signinjti:<nonce>`, 120 s, best effort across data centres like `embedjti:`), finds the account by `acctadv:<uid>` ONLY (`accountByAdvaultId`: never by email, never creates or links), requires the same email (id-only test accounts: an empty/`.invalid` email), refuses admins (`isAdminEmail`), then sets `sv_session` and 303s to `to`. `to` is a local path only (`safeLocalPath`); any failure = `/login?next=<to>`. Tokens are never logged (only the refusal reason). No new secret. **Deploy order:** advault-api + advault-web first (an older AdVault has no `/auth/handoff` page), then this Worker. Tests: `test/signin-handoff.test.ts`.

## Quotes, call-backs, bookings, review requests (2026-11-27, `src/leads*.ts`, `src/qr.ts`)

- **AdVault keeps the leads and sends every email** (it holds the mailer token). SiteVault stores no lead: the customer site's forms post to its own host and the Worker forwards to AdVault (`leads-api.ts`, bearer `INTERNAL_TOKEN` to `ADVAULT_API_URL`, 8 s, never throws): `POST /internal/sitevault/leads` `{ slug, kind: quote|callback|booking, name, phone, email?, message?, bestTime?, photoUrls?, booking?: { service, durationMin, start (ISO with offset), timezone }, source?: { referrerHost?, utmSource?, utmCampaign? }, idempotencyKey, ownerEmail?, advaultUserId? }` -> 201 `{ leadId }` / 409 `slot_taken`; `GET .../leads/busy?slug=&from=&to=`; `GET .../leads?slug=&advaultUserId=&email=`; `POST .../leads/:id/status` and `.../leads/:id/review-request`. AdVault down = "couldn't send, please call {phone}", form values kept, uploaded photos deleted. **Deploy advault-api first.**
- **Plan gate: `leadFeaturesOn` (leads.ts), the ONE place.** On for every published site for now; pricing is Anil's call.
- **Customer site** (`<slug>.3pandasite.com`, no script needed): "Request a quote" (up to 3 photos) / "Call me back" section before Contact (`POST /lead`); "Book online" after Services when on (`GET /book` service -> day -> time, `POST /book`). Honeypot `website` + 6 well-formed submissions per IP per site per hour (`rl:lead:`). Source = Referer host (not our own) + utm_source/utm_campaign of the page URL, read server-side in `serveSite` and carried as hidden `src_ref`/`src_us`/`src_uc`. Idempotency key = `<slug>:<idem>`, a random hidden field per page view.
- **Lead photos:** R2 `leads/<slug>/<random>.<ext>` (web-sized), served ONLY on the main host at `/lead-photo/<slug>/<file>` (capability URL, `private`, noindex); never in `siteFileKeys`, so `/p/` refuses them. Removal and the admin delete remove `leads/<slug>/` (and old addresses). Optional ops: an R2 lifecycle rule on `leads/` if we want them to expire.
- **Bookings (request-based v1):** `site.booking` `{ on, services[≤6]{name,durationMin,price}, weekly[0=Sun..6][≤2 windows "HH:MM"], timezone (US zones, default from the state in town/address), leadHours, daysAhead }`. Slots computed here (`freeSlots`: Intl only, one offset per window unless DST changes inside it) minus AdVault's busy times; a taken slot is refused here and again by AdVault (409). Email required. No payments, no calendar sync.
- **Reviews:** `site.reviewLink` (Google hosts only, `parseReviewLink`) or `site.placeId` (internal create / drafts take optional `placeId`) -> `reviewUrlFor`. Customer `/review` = a friendly ask + button to Google; owner `GET /edit/<slug>/review-card` = printable card with a server-made QR SVG (`qr.ts`, byte mode, ECC M, v1-10, no dependency) of the `/review` address; `GET /api/internal/sites/<slug>/review-link` (INTERNAL_TOKEN, follows aliases) -> `{ url }`. `site.googleRating` is only what the owner typed; we never fetch from Google.
- **Owner UI:** edit page section `#bookings` (its own form, `POST /api/sites/<slug>/bookings`, key or session, embed-aware); `/account` "Requests from your website" (`leadsSection`) with Confirm/Decline (bookings), Mark contacted/done, Ask for a review -> `POST /account/leads/<id>/status|review-request` (session + Origin, site must be the account's). Tests: `test/leads.test.ts`, `test/leads-routes.test.ts`.

## Builder: preview last, confirm before publishing (2026-11-20)

- "Preview your website in different styles" (`#website-style`, the id AdVault's `sitevault:sections` focus relies on) is the LAST section, right before the attest tick and the submit button, in every mode (new, edit, embed create/edit).
- Above the form: `#preview-banner` ("Don't worry: you'll see a preview..."; an already-published site: "Changes go live only when you press Save changes.").
- **Confirm before going live** (`PUBLISH_CONFIRM_SCRIPT`, nonce'd, registered before the builder's submit handler and stops it): any `form[data-confirm-publish]` shows an in-page panel ("You're about to publish your website. It will be live at <address> for anyone to see. Publish now?", "Yes, publish" / "Go back"); only yes sends it. On: the create form (`publish` when it goes live at once = `publishesNow`: billing off, admin, or an AdVault draft without `pay`; otherwise `create` wording, since the pay button publishes) and the pay-to-publish buttons (`publishButtons`, done + edit page). Not on saving edits or renewals. **No-JS path unchanged** (no confirm without JS). Tests: `test/builder-publish.test.ts`.

- **"Preview my website" (`POST /preview[?site=<slug>]`, `previewSite` in index.ts):** a button next to the submit (`formaction`, `formtarget="_blank"`, `formnovalidate`; both builder scripts let it through untouched) posts the form as it is; the Worker validates it with `parseContent` + `checkPhotos` exactly like create (errors -> a "Fix these" list page) and renders it with the live `renderSite`, plus a sticky "Preview — not published yet" bar, `noindex` meta + `x-robots-tag`, `no-store`. **It never writes** (no KV/R2/D1, no account, site, address or rate-limit counter) and needs Origin = PUBLIC_ORIGIN. Photos are never R2 keys from the form (`RenderContext.photoSrc`): new uploads inline as data: URIs from the request (JPEG/PNG/WebP, 12 MB total; others noted "show after you save"), an AdVault draft's own photos only via `sessionDraft`, the edit page's kept photos only via `authorize` + that site's keys. Video, before & after, menu and listings are not previewed. Tests: `test/preview.test.ts`.

## Owner edit page: three tabs (2026-11-20)

- `/edit/<slug>` (NOT embed mode) is the owner's one place: tabs **Edit your website | View your website | Stats** (`OWNER_TABS`, `ownerTabsHead`/`ownerTabsTail`, `OWNER_TABS_SCRIPT` in pages.ts). Tabs are `<a role="tab" href="#edit|#view|#stats">`; the script switches without reload (aria-selected, roving tabindex, arrows/Home/End), keeps the tab in the hash, and any other hash id (`#reviews`, `#website-style`) opens the tab holding it. No JS = panels stacked, tabs are jump links. `/account` buttons link to `#edit` / `#view` / `#stats`.
- **≥1024px:** the Edit tab shows the form left and the View panel right (sticky), section widened to 92rem. Phones: View is its own tab.
- **Right-side view = `GET /edit/<slug>/view`** (`ownerView`, index.ts): the SAVED site via `renderSite` on the MAIN origin (owner: edit key or session; published, unpublished or paused all render, with a status bar), photos from this origin's `/p/`, never counted, no pings, noindex, no-store, `frame-ancestors 'self'`. Links get `target=_blank` and root-relative links point at the customer host (`ownerFrame`). Customer sites keep `frame-ancestors 'none'` (we never frame `*.3pandasite.com`). The edit page adds `frame-src 'self'` and keeps `frame-ancestors 'none'`. **"Refresh preview"** = a `form="builder"` submit to `POST /preview?site=` with `formtarget="sv-view"` (works without JS); `/preview` responses are `frame-ancestors 'self'`. After a JS save the page reloads itself (`res.edit` in the save JSON, non-embed only) with `?saved=1` so the frame shows the saved site; the no-JS save still 303s to the public site.
- **Stats tab** (`statsPanel`, `src/charts.ts`): cards for sources, places, devices, taps (Bars | Pie | Table) and visits by day (Line | Bars | Table). Inline SVG built on the server, every view in the HTML (first shown, others `hidden`), the toggle only flips `hidden`/`aria-pressed`. Pie: top 6 + "Other" (grey), role=img + aria-label summary, legend with %. Palette: dataviz dark slots. Basic: count + upgrade note, no charts. Embed mode keeps the old single column and collapsed Visitors section. Tests: `test/owner-tabs.test.ts`.

## FAQ and panda helper (2026-11-24, `src/help.ts`)

Looks like an AI chat, isn't one: word matching over text we wrote (ported from
AdVault `web/src/lib/help/match.ts`). `/faq` and `POST /api/help` share
`helpTopics(billingConfig, now)`, so prices follow billing.ts. `layout` puts
`HELPER_MARK` on every own page except embed, admin and message pages; `html()`
swaps it for a nonce'd `/helper.js` (`helper-client.ts`). Never on customer
sites. Nothing typed is stored; an unanswered question goes to /contact through
sessionStorage. Change an answer with the rule it describes. Tests: `test/help.test.ts`.

## Addresses (`src/address.ts`)

The business picks `<slug>.3pandasite.com`; the default is the shortest free one of name, name-type, name-town. Rules: 3-40 chars, a-z0-9 and single hyphens, RESERVED service words, and big-brand names refused (substring for long brands, whole word for short or ambiguous ones like "irs", "chase", "apple", so "first" and "pineapple" still pass). `GET /api/address` checks availability (public, CORS *). Renames: up to `MAX_RENAMES` (3) from the edit page; every old address is an `alias:<old>` KV key pointing at the current slug (no chains), served as a 301, and is never handed to anyone else. Photos keep their original R2 keys; the subdomain serves a file only if it is in that site's `photos`/`video`/`beforeAfter`. `GET /api/internal/resolve?slug=` (INTERNAL_TOKEN) lets AdVault follow a rename.

**Reservations (2026-11-23):** KV has no create-if-absent and caches "not found" for up to 60 s, so every NEW address (create, default, rename) is first reserved with an atomic conditional put of R2 `addr/<slug>` (`reserveAddress`, index.ts). KV stays the record: after 10 minutes a reservation with no `site:`/`alias:` behind it can be taken over, so older sites need no backfill. Failed creates and the admin delete release it. One-per-phone and one-per-account are still KV check-then-write. Tests: `test/address-race.test.ts`.

**Main host only:** http -> https (301; 308 for non-GET; not `/webhooks/`) and HSTS one day, in the Worker (`httpsRedirect`, `withHsts`). Local `wrangler dev` needs `dev.upstream_protocol = https` (set in wrangler.jsonc) or it loops. `/sitemap.xml` lists `SITEMAP_PATHS`: keep it the pages with a `path`.

## Owner accounts (`src/accounts.ts`, 2026-11-15)

Email + password (PBKDF2-SHA256, 100k iterations, the Workers max). KV: `acct:<id>`, `acctemail:<email>` -> id, `sess:<sha256(token)>` -> id (30 days). Cookie `sv_session` (HttpOnly, Secure, SameSite=Lax) on the MAIN site only; customer sites never get a cookie. The build form signs you up (fields `acct_email`/`acct_password`) unless signed in; the site gets `ownerId` and joins `account.sites`. Pages: `/login`, `/signup`, `/account` (My websites), `POST /logout`, `POST /account/claim` (paste an old edit link to adopt a site). `authorize()` accepts the edit key OR the owner session; session-only POSTs need `Origin` = PUBLIC_ORIGIN. 10 auth tries per IP per 15 min. `account.sites` keeps the slug a site was added under; a rename doesn't update it, so `accountSites`/`ownedSite` follow `alias:` keys. **One website per account:** `/new` redirects an owner who has a site to `/account`, create and claim refuse a second one, and the nav/home show "My website" instead of "Build my website" (`layout({ owner })`). No password-reset email yet (says email us). **Same login as AdVault:** when the SiteVault password doesn't match, `/login` asks AdVault `POST {ADVAULT_API_URL}/internal/sitevault/verify-login` (bearer INTERNAL_TOKEN; ADVAULT_API_URL is the DNS-only api-internal host) and signs them in to the account linked to that AdVault user (`accountForAdvault`: KV `acctadv:<advaultUserId>`, else same email, else a new password-less account). AdVault sends `ownerAdvaultUserId`/`ownerEmail` on internal create, and backfills older sites via `POST /api/internal/sites/<slug>/owner` (never moves an owned site). The AdVault password is never stored here.

## One 3PandaLabs account (2026-11-16)

**The login lives in AdVault's `users` table, shared by AdVault and SiteVault**
(advault `lib/sharedAccount`, `api/ROUTES.md` "Internal: SiteVault"). The KV
`acct:` record keeps SiteVault's part (sites, sessions) linked by
`advaultUserId`. Helpers in `src/accounts.ts`, all bearer `INTERNAL_TOKEN` to
`ADVAULT_API_URL`, 8 s timeout, never throw:

- **Sign-up** (`/signup` and the build form, `signUpShared`): `POST
  /internal/sitevault/accounts` creates the user with `signup_app = sitevault`;
  the KV account gets `advaultUserId` and `pw: null`, and `/login` then checks
  the password with AdVault (verify-login). 409 `email_exists` = "already has a
  3PandaLabs account, sign in" (never linked: a sign-up proves nothing). AdVault
  down or unconfigured = a local-password account, moved later. New passwords
  need 10+ characters (AdVault's rule); older 8-9 character ones still work.
- **Lazy move** (`moveToSharedAccount`, in `authSubmit`): an account with `pw`
  and no `advaultUserId` that signs in with its SiteVault password is created in
  AdVault with that password, its original `createdAt` and its first site's time.
  Created = local `pw` dropped. Email already in AdVault = linked, NEITHER
  password changed, local `pw` kept (so both passwords work, as before). Never
  relinks an AdVault id held by another account. Failure = unchanged, retried
  next sign-in.
- **Usage** (`markSitevaultUsed` / `reportSitevaultUse`, `ctx.waitUntil`): `POST
  /internal/sitevault/usage` when an owner creates or claims a site and on every
  sign-in of a linked account that has one (self-healing for older sites and
  failed reports). AdVault stamps `sitevault_first_used_at`; its
  `account_app_usage` view defines **SiteVault-only = has a SiteVault website
  and never made an AdVault campaign** (advault CLAUDE.md "One 3PandaLabs
  account"). AdVault stamps sites it makes through "Make me a website" itself.
- **Deploy order**: advault-api first (the routes must exist), then this
  Worker. No new secrets: the same `INTERNAL_TOKEN` / `ADVAULT_API_URL`.
- Availability: a moved or new account can only sign in while AdVault's API
  answers. Accepted for one source of truth (no stale second password).
- Privacy and terms pages (`pages.ts`) describe the shared account; change them
  with any change to what it stores.

## One website per account

The limit is **one website per account**, not per phone number. Create (`/new` redirect, the create check and claim) and AdVault's internal create (409 `account_has_site`) all refuse a second site for an account; admins are exempt ("Build another website"). A phone number is NOT globally unique any more (removed 2026-11-25): two different businesses/accounts may use the same number, and an owner can set their site's phone to anything — the old `phone:<digits>` index and `PHONE_TAKEN` are gone. Same name in the same town (`nt:<name>|<town>`) is still only flagged (`possibleDuplicateOf`, in KV metadata and the admin list), never blocked.

## Billing & stats

- **Switch: `BILLING` var** (wrangler.jsonc, default `"off"`). Off = everything free, exactly as before (no billing record is stored on new sites, no paused pages, offers free). On = the plans in `src/billing.ts` (pure rules, unit-tested): SiteVault-made sites are free to build and start `pending` (unpublished) until Basic $49/yr or Pro $89/yr is paid; **festive season price** (`FESTIVE_UNTIL`, 2027-01-31): Basic $29/yr and Pro $59/yr locked for life (`billing.festive`, Stripe prices BASIC_FESTIVE / PRO_FESTIVE); AdVault-made sites are live with a year of Pro (the $10 AdVault charges), then Pro $49/yr; 2 free offer credits per site, 5 more for $10. 14-day grace after `paidUntil`, then a "paused" page (name + phone). Sites with no `billing` field (made before the switch) are paid until `EARLY_ACCESS_UNTIL`.
- **Admin comp (`ADMIN_EMAILS`, a Worker secret since 2026-11-29: `wrangler secret put ADMIN_EMAILS`, never a var in wrangler.jsonc, since this repo is public; git history still has the old value)**: a comma-separated allowlist of owner emails (3PandaLabs admins). A site created by a signed-in owner whose email is on the list gets `compBilling()` (`billing.comp = true`): published free at once, `siteState` always `live`, never pending or paused, no pay buttons (billing section shows "Comped (free)"). Admins are also **exempt from one-website-per-account** (the `/new` redirect, the create check and the claim check all skip them, and `/account` shows "Build another website"). **`GET /admin`** (session-gated by `isAdminEmail`, not `ADMIN_TOKEN`) is their dashboard: tabs for status totals (published/unpublished/overdue/paused), per-category counts, and a list of every live site. It loads every site, so it's fine at current scale but would need richer key metadata to scale. `isAdminEmail` (index.ts) is the check; it's only as strong as the account's email until email verification exists, so the admin should claim the email by signing up first.
- **Stripe via fetch** (`src/stripe.ts`, no SDK), shared org account. Secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`; vars `STRIPE_PRICE_BASIC/BASIC_FESTIVE/PRO/PRO_FESTIVE/PRO_ADVAULT/CREDITS`. Missing ones make only checkout/portal (and the webhook) answer 503.
- Routes: `POST /api/billing/checkout`, `POST /api/billing/portal` (edit key in the form), **webhook `POST /webhooks/stripe`** (signature-checked). Everything is tagged `metadata.app = "sitevault"`; the webhook acknowledges and **ignores events for any other app**. Processed event ids live in KV `evt:<id>` for 30 days (no double credits). Upgrades = a new Checkout; the webhook cancels the replaced subscription with proration.
- **D1 `STATS`** (database `sitevault-stats`, `web/migrations/`): aggregate `daily` counters per slug/day/source/country/city/device; views and call/directions taps (HTML `ping`, `POST /t/<kind>` on the customer host, no JS). No IP, UA or full referrer stored. Written via `ctx.waitUntil`; skipped if the binding is absent. Pro (or BILLING off) sees the breakdown on the edit page; Basic sees the 30-day total. Since 2026-11-20 the owner's **My website** (`/account`) shows the same stats OPEN under the site link ("Visitors (last 30 days)", `visitorsSection(v, false, true)`, data from `visitorsFor`, shared with the edit page); admins' `/account` is unchanged. Never on the customer site.

## Daily backup (2026-11-29, `src/backup.ts`)

- R2 **`sitevault-backups`** (location ENAM; binding `BACKUPS`). Daily: `kv/SITES/<date>.jsonl.gz` (every key: value, metadata, expiration), `d1/sitevault-stats/<date>.jsonl.gz` (schema lines, then rows), `r2-inventory/<date>.jsonl.gz` (every `sitevault-photos` object: key, size, etag, uploaded), and `photos/<key>`: a second copy of each NEW `sites/` file (uploaded since the last successful run's start, minus 6 h). Never `leads/` (deleted after 90 days per the privacy page), `drafts/` (1 hour) or `addr/`. Dated files older than 30 days are deleted; `photos/` copies never are.
- **Free Workers plan (10 ms CPU a cron invocation, 1,000 binding ops):** cron `*/5 3-4 * * *` (keep in sync with `BACKUP_CRON`); a run is a resumable state machine in `_state/run.json` (R2, strongly consistent). Each tick does a bounded chunk and writes a gzip member under `_tmp/<date>/`; finalize joins them (concatenated gzip members = one gzip stream; multipart for large files). `_state/last-success.json` holds the last summary.
- **Alerts:** 3 failed ticks in a row, or not done by 04:55 UTC, page the org's public ntfy.sh topic (secret `OPS_NTFY_TOPIC`, same topic as the watchdog). Unset = `console.error` only. Summary logged as `backup done`.
- Restore: `gunzip` the JSONL and `wrangler kv bulk put` / `wrangler d1 execute` / copy `photos/` back. Tests: `test/backup.test.ts`.

## Rules that matter

- **Facts only.** A site shows only what the business typed. No generated
  claims. If Claude copy help is added, the prompt must forbid invented facts.
- **No links in free text** (`LINK_PATTERN` in `site.ts`): a business card,
  not a redirect page, so SiteVault can't become a phishing host.
- **Escape everything** with `esc()`; JSON-LD via `jsonForScript()`. Strict CSP:
  the only script anywhere is FIRST-PARTY and nonce'd (`script-src 'nonce-…'`,
  no external/eval). Customer sites run one small inline motion script (`SITE_JS`
  in `render.ts`: scroll reveals, hero ken-burns, gallery lightbox) — progressive
  (works with JS off via the `.js` class gate), reduced-motion aware, no network,
  no cookies, no trackers. Hold pages (`renderHold`) stay script-free. Builder
  pages use their own per-response nonce.
- **Accessibility is required** (US ADA website suits): landmarks, headings,
  alt text, focus outlines, 44px targets, 4.5:1 contrast for every
  `CATEGORIES[*].brand` colour against white.
- **Visits to sitevault.3pandalabs.com itself** (2026-11-25): `COUNT` in `helper-client.ts` beacons to our own counter (3pandalabs/admin `visits/`, admin page Visitors tab). Totals only; first path segment only. Never on customer sites.
- **Privacy**: no third-party analytics or trackers, on SiteVault or
  customer sites; the ONLY cookies are the sign-in cookie on the main site, set only when someone signs in, the Android app's `sv_app` session cookie (no ID; see "Android app: payments on the website only"), and the referral cookie `3pl_ref` (partner code only, set only after a `?ref=` link; see "Referral program") (our own aggregate visit counts are described on the privacy page). Maps are a link, never an embed. Change the privacy page in the
  same PR as any change to what is stored.
- Edit access is a **secret edit key** (only its SHA-256 is stored), shown
  once on the done page. **No self-service delete** (2026-11-15): owners email sitevault@3pandalabs.com; ops confirms by calling the site phone, cancels any Stripe subscription, checks no AdVault campaign links to it, then `POST /api/admin/sites/<slug>/remove` (ADMIN_TOKEN). Removal deletes photos and keeps a `removed` record
  so the slug isn't reused.
- **Account deletion (Play, 2026-11-22):** `/account` has a "Delete my account" box linking `/go/advault?to=/dashboard/settings#delete-account` (one-tap sign-in to AdVault's Settings -> Delete account; the account is the shared one stored by AdVault). Public URL for Play: `/privacy#delete-account` (steps, what is deleted vs kept). The website is still removed by email only (above). Tests: `test/accounts.test.ts`, `test/signin-handoff.test.ts`.
- `/metrics` uses the shared org envelope (`app/collectedAt/uptimeSeconds/
  counts/traffic/process/database`); `uptimeSeconds/traffic/process/database` are null for
  a Worker (no process; `Date.now()` at module scope is 0 in Workers, which once reported ~56 years). The admin page shows null as "—".
- **HEAD = GET without a body** on every route (the `fetch` wrapper routes it as GET with `head` set: no visit counted, a `/done` handoff not used up). Other methods on a customer site get 405 (`allow: GET, HEAD`), never a redirect: a 302 to `/` keeps the method and looped. Worker-level tests: `test/worker.test.ts` (in-memory KV/R2/D1).

## Referral program (2026-11-28, `src/referral.ts`) — DRAFT terms, owner review pending

The program (codes, attribution, commissions, payouts, partner page, terms)
lives in AdVault (advault CLAUDE.md "Referral program", `lib/referrals`,
config `api/src/lib/referrals/config.ts`), because the account store is shared.
SiteVault only:
- `withReferral` (index.ts fetch wrapper): a MAIN-host GET with `?ref=CODE`
  sets `3pl_ref=CODE` (60 days, `Domain=3pandalabs.com`, first click wins: the
  same rules as AdVault `web/src/lib/referral.ts`) and counts one click
  (`POST {ADVAULT_API_URL}/referrals/click`, waitUntil). Never on customer
  sites or embed mode.
- Sign-up (`/signup` and the build form) passes the cookie's code to
  `POST /internal/sitevault/accounts` as `referralCode`.
- The Stripe webhook forwards each paid SiteVault payment
  (`invoice.paid`; `checkout.session.completed` only for one-time payments)
  for an AdVault-linked owner to `POST /internal/sitevault/referral-payments`
  (`referralPaymentFromStripe`). Refunds/disputes are handled by AdVault's own
  Stripe endpoint (same Stripe account).
- `/account` "Refer & earn" -> `/go/advault?to=/dashboard/refer`; footer
  "Referral program" -> AdVault's `/referral-terms`. Privacy page lists the cookie.
- Deploy order: advault-api + advault-web first. Tests: `test/referral.test.ts`.

## Ambassador referral program (2026-12-23, `web/src/ambassador.ts`)

Org-wide program (same data model and `/metrics` shape as evitevault #225, prepvault #23, taxvault #21): helpers share `?ref=CODE` links, 3PandaLabs pays per QUALIFIED customer, **the user gets nothing** (Play bans incentivised installs; never add a user reward). Separate from the older partner program above (`3pl_ref`, AdVault commissions), which is untouched.
- Capture (`withAmbassador`, index.ts): main-host GET `?ref=` sets host-only cookies `sv_ref` (code, first wins, 30 days) and `sv_dev` (random device id), POSTs one click `{app:"sitevault",code}` to `counts.3pandalabs.com/ref/click` (server-side, not for bots), and adds `&referrer=ref%3DCODE` to the Play link in HTML for visitors carrying a code. Codes: A-Z0-9, 4-20.
- D1 `STATS` migration `0002_ambassador.sql`: `ambassador_accounts` (one row per tagged account: code, signup_at, salted device/network hashes, flag_reason, activated_at, paid_at, refunded_at) and `ambassador_payments` (Stripe ids of the first payment, to match refunds). Apply with `npx wrangler d1 migrations apply sitevault-stats --remote` BEFORE deploying. Hash salt: optional secret `REF_HASH_SALT`, else `INTERNAL_TOKEN`.
- Tag at sign-up only (`/signup` and the build form), never changes. activated_at = first website built; paid_at = first paid website published (Stripe `invoice.paid` / one-time plan payment on a live site; credits excluded). QUALIFIED = paid within 30 days of sign-up, not refunded or disputed within 14 days, and 14 days have passed, not flagged. `AMBASSADOR_POINTS = 10` (config; admin edits the real value). Flags: same device hash as an earlier tagged account; 4th+ sign-up for one code from one network /24 (/48) in 24 h.
- `GET /metrics` gains `referrals[{code,signups,activated,qualified,flagged}]` (aggregates only).
- Nudge: in-app only (`/account` banner for an unpublished website). No email nudges (CAN-SPAM would need a postal address).
- AdVault-made sites (sign-up happens in AdVault) are not tagged here. Tests: `test/ambassador.test.ts` (real SQLite via node:sqlite). Privacy page: "Ambassador referral codes" paragraph.

## Android app (Google Play)

Trusted Web Activity in `android/` (Bubblewrap), package
**`com.threepandalabs.sitevault`** (renamed from `com.threepanda.sitevault`
before the first Play upload, 2026-11-22). `/.well-known/assetlinks.json` is
`ASSET_LINKS` in `src/pwa.ts`: the upload key now; add EVERY Play App Signing
fingerprint once the Play app exists. Build, signing, listing copy and policy
answers: `infra/play-store/README.md` and `listing.md`.

## Android app: payments on the website only (TODO: revisit Play alternative billing at 10%)

TEMPORARY (owner decision 2026-11-26, US-only Play launch; `TODO(android-payments)` in code). Google Play's US rules mean taking Stripe payments in the app, or linking out to a payment page, needs a Google program and a ~10% fee. So inside the app there is NO way to start a payment and NO link to one; people pay on the website in a normal browser.

- **Detection (`src/app.ts`, server side):** in the app = `?source=twa` (the TWA `startUrl`), a `Referer` starting `android-app://com.threepandalabs.sitevault`, or the `sv_app=1` cookie (session, not HttpOnly, no ID) set by the Worker when either signal is seen. Main host only; embed mode (`/embed/*`, `/api/embed/sites`, `?embed=1`) is untouched.
- **Hiding:** pages wrap payment UI in `payOnly()` (replaced by `APP_PAYMENTS_MESSAGE`, adjacent ones merged) or `payDrop()` (removed). `withAppMode` (index.ts fetch wrapper) runs `stripPayments` on every main-host HTML response in app mode, with a backstop that removes any `/api/billing/` form and Stripe/`siteOffer=` link that missed its markers. `POST /api/billing/checkout` and `/portal` answer 403 in app mode. **Any new payment button or paid link must be wrapped** (or it is only caught by the backstop if it is one of those forms/links).
- **Wrapped today:** edit page "Plan & billing" buttons (publish, renew, upgrade, buy credits, Manage billing, Finish in AdVault + the "$10 in AdVault" text), the done page's publish buttons, the edit page's AdVault offer-ad link, the signed-in header "Video ads" link, the home page's AdVault promo box ($10 website / "Make a YouTube ad, $X").
- **Shared cookie jar:** a TWA uses Chrome's cookies, so `sv_app` can reach a normal Chrome tab. App-mode pages carry `<html data-sv-app>` and `APP_MODE_SCRIPT` (own nonce added to the CSP): a tab with the app signal keeps a sessionStorage flag; a tab without it (and not an installed PWA window) clears the cookie and reloads once, so the browser shows payments again.
- Wording: ONE constant `APP_PAYMENTS_MESSAGE`. Tests: `test/app-payments.test.ts`, `test/app-mode-script.test.ts`. Privacy page lists the cookie.

## Social links (2026-12-13, `parseSocialLink` in site.ts, `socialNav` in render.ts)

Owners can add an optional Facebook page and Instagram profile (`site.facebookUrl` / `site.instagramUrl`, null or absent = none; older records need no backfill). They are the ONLY owner-typed links besides the Google review link, so the no-links-in-free-text rule (`LINK_PATTERN`) is untouched and these two fields are checked by host allowlist instead: Facebook `facebook.com`, `www.`, `m.`, `fb.com`; Instagram `instagram.com`, `www.`. A full address or just a page name / handle is accepted; stored normalised as `https://www.facebook.com/<path>` and `https://www.instagram.com/<handle>/`. https only (http upgraded), no userinfo or port, safe path characters only, query and fragment dropped (the one exception: a numeric `profile.php?id=`), max 200 chars, share/login/post URLs refused. Validation lives in `parseContent`, so the public builder, edit page (incl. embed editor), `/api/embed/sites`, internal create (optional text fields `facebookUrl`/`instagramUrl`), `POST /preview` and the owner View tab all share it. Customer sites show 44px icon links (`nav.social`, `target=_blank rel="noopener noreferrer nofollow"`, aria-label) just above the "Website by SiteVault" credit in the footer of the site and its policy/lead pages (not the hold or paused page), and add them to the JSON-LD `sameAs`. Plain links only: no script, embed, pixel or request to those services; the privacy page says so. Tests: `test/social-links.test.ts`.

## Git

Branch, PR, merge; never `git add -A`. Commit identity per the org
convention (3pandalabs-admin noreply).
