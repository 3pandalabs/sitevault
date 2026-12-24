-- Ambassador "actions" (src/ambassador.ts): set-once timestamps per tagged
-- account, Unix milliseconds. NULL = not done yet. No backfill: counting starts
-- when this ships. Only used for per-code totals (never exposed per account).
-- Apply with: npx wrangler d1 migrations apply sitevault-stats --remote
ALTER TABLE ambassador_accounts ADD COLUMN site_published_at INTEGER;    -- owner's first website live
ALTER TABLE ambassador_accounts ADD COLUMN domain_connected_at INTEGER;  -- first custom domain connected
ALTER TABLE ambassador_accounts ADD COLUMN renewed_at INTEGER;           -- second successful paid period (first subscription_cycle invoice)
