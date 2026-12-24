-- Ambassador referral program (src/ambassador.ts). One row per ACCOUNT that
-- signed up through an ambassador's ?ref= link (never any other account).
-- Times are Unix milliseconds. Device and network are stored only as salted
-- hashes (never the raw id or IP). Users get no reward from any of this.
-- Apply with: npx wrangler d1 migrations apply sitevault-stats --remote
CREATE TABLE IF NOT EXISTS ambassador_accounts (
  account_id   TEXT PRIMARY KEY,
  ref_code     TEXT NOT NULL,
  signup_at    INTEGER NOT NULL,
  device_hash  TEXT,
  net_hash     TEXT,
  flag_reason  TEXT,            -- same_device | ip_burst; flagged accounts never count
  activated_at INTEGER,         -- first website built (or first payment)
  paid_at      INTEGER,         -- first paid website published
  refunded_at  INTEGER          -- a refund/dispute within 14 days of paid_at
);
CREATE INDEX IF NOT EXISTS ambassador_code ON ambassador_accounts (ref_code);
CREATE INDEX IF NOT EXISTS ambassador_device ON ambassador_accounts (device_hash);
CREATE INDEX IF NOT EXISTS ambassador_burst ON ambassador_accounts (ref_code, net_hash, signup_at);

-- Stripe object ids of an account's first payment, to match a later refund.
CREATE TABLE IF NOT EXISTS ambassador_payments (
  ref        TEXT PRIMARY KEY,
  account_id TEXT NOT NULL
);
