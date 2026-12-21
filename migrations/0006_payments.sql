-- 0006_payments.sql — the plan's payment orders, the idempotent grant ledger and the
-- metered AI seconds the pricing contract sells (Pro 160 s/mo, Studio 440 s/mo, a
-- non-expiring 160-second pack). One order row is written before the visitor is sent to
-- the payment provider; a grant is keyed by (provider, mode, provider session) so a
-- return and a webhook for the same payment can never grant twice.

CREATE TABLE IF NOT EXISTS pay_orders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  period TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  mode TEXT NOT NULL,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  provider TEXT NOT NULL DEFAULT 'stripe',
  provider_session_id TEXT,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  provider_payment_intent TEXT,
  intro_applied INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS pay_orders_session
  ON pay_orders(provider, mode, provider_session_id);
CREATE INDEX IF NOT EXISTS pay_orders_account
  ON pay_orders(account_id, created_at);
CREATE INDEX IF NOT EXISTS pay_orders_intent
  ON pay_orders(provider_payment_intent);

-- Provider notifications already handled, by the provider's own event id.
CREATE TABLE IF NOT EXISTS pay_events (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Non-expiring seconds bought as a pack (the plan's "160 seconds, never expire").
CREATE TABLE IF NOT EXISTS ai_pack_balance (
  account_id TEXT PRIMARY KEY,
  seconds_remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- Fixed-window rate limiting for the metered job routes (per account or per job).
CREATE TABLE IF NOT EXISTS ai_rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE users ADD COLUMN plan_period TEXT;
ALTER TABLE users ADD COLUMN plan_renews_at TEXT;
ALTER TABLE users ADD COLUMN provider_customer_id TEXT;
ALTER TABLE users ADD COLUMN provider_subscription_id TEXT;

-- The plan's own status column (active, canceled, past_due, refunded).
ALTER TABLE users ADD COLUMN tier_status TEXT;
