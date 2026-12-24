-- Orders: the site's own durable order record created at checkout time and
-- later matched by fulfillStripeEvent (already-verified Stripe events only)
-- against metadata.shipsite_project_id / metadata.order_id / metadata.shipsite_tier_id.
CREATE TABLE IF NOT EXISTS pay_orders (
  order_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL,
  livemode INTEGER NOT NULL,
  session_id TEXT,
  status TEXT NOT NULL DEFAULT 'created',
  granted_at TEXT,
  user_sub TEXT,
  user_email TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pay_orders_session ON pay_orders (session_id);

-- Dedupe of provider notifications across /api/pay/webhook and the relay
-- mount: one row per Stripe event id and per business effect (order + kind),
-- so a retry or a second route can never grant twice.
CREATE TABLE IF NOT EXISTS pay_dedupe (
  key TEXT PRIMARY KEY,
  stripe_event_id TEXT,
  recorded_at TEXT NOT NULL
);
