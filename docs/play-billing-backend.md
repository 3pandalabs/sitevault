# SiteVault Play billing: backend (India)

Backend half of `docs/india-play-billing-plan.md`. Inert unless `PLAY_BILLING=on`, so merging changes nothing until the owner sets it up. The Stripe path is untouched. No app, UI, phone or region changes are in this PR.

## Files
- `web/src/play.ts`: Play Developer API client (service-account JWT via WebCrypto RS256, `products.get`, `acknowledge`, `consume`, voided purchases).
- `web/src/playBilling.ts`: verify route, refund sync, `/metrics` row.
- Wiring in `web/src/index.ts` (route, `scheduled`, metrics) and an hourly cron `7 * * * *` in `web/wrangler.jsonc`.

## Route
`POST /api/billing/play/verify`, JSON `{slug, key?, productId, purchaseToken}`. Auth is the same as checkout (edit key, or the signed-in owner with a same-origin request). Allowed inside the Android app on purpose (the Stripe routes are blocked there).

Products: `sv_in_basic_1y` (Basic), `sv_in_pro_1y` (Pro), each one year.

| Result | Meaning |
|---|---|
| 200 `{ok, plan, paidUntil, settled}` | applied (or an exact replay) |
| 202 `{status:"pending"}` | slow payment (UPI/cash); nothing stored, the app asks again later |
| 400 `unknown_product` / `bad_token` / `purchase_not_valid` / `region_not_supported` / `purchase_refunded` | rejected |
| 403 | not the owner |
| 404 `play_disabled` | `PLAY_BILLING` not `on`, or `BILLING` off |
| 409 `purchase_already_used` / `in_progress` / `stripe_subscription_active` / `would_downgrade` / `comped` | conflict |
| 502 / 503 | Google unreachable / not configured |

Rules: Google's answer decides (purchaseState 0, `regionCode == IN`, not consumed). A token is claimed in KV before Google is asked, then applied once, to one site. `paidUntil = max(now, paidUntil) + 365 days`, status active, `renewing=false`, plan set to what was bought; the same 14-day grace and paused page as Stripe apply. The purchase is then acknowledged and consumed (consuming is what lets the owner buy the next year). If that fails the grant stays and the next verify or the hourly sync retries.

## Refunds
Hourly cron (`PLAY_SYNC_CRON`) reads Google's voided purchases (watermark in KV `play:sync`, 1 h overlap, 29-day max look-back) and revokes matching tokens: the year is taken back off `paidUntil`; a first purchase with no prior paid time pauses the page at once. It also retries unsettled acknowledge/consume.

## KV keys (SITES namespace)
`play:tok:<sha256>` (one per purchase; holds slug, token, state applied/revoked, order id), `play:sync` (watermark).

## Admin metric
`GET /metrics` gains `play: {enabled, configured, applied, revoked, unsettled, testPurchases, lastSyncAt, lastSyncError}`.

## What the owner must set
```
wrangler secret put PLAY_SERVICE_ACCOUNT_JSON   # service-account key file (JSON, or base64 of it)
# then, to switch on (var in wrangler.jsonc, or dashboard):
PLAY_BILLING=on
# optional, defaults to com.threepandalabs.sitevault:
PLAY_PACKAGE_NAME
```
Play Console: in-app products `sv_in_basic_1y` and `sv_in_pro_1y` (INR); link the Google Cloud service account under API access with "View financial data" and "Manage orders and subscriptions". Nothing secret goes in git.

## Known gaps
KV has no transactions, so the token claim narrows the double-spend race but does not make it impossible. The Play flow, including the voided-purchases paging parameter, is unproven against real Google responses (PrepVault's flow is also not yet proven end to end): test one real purchase and refund with a license tester first.
