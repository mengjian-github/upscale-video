-- Pay orders, webhook dedupe and refund dedupe (payments go live).
CREATE TABLE IF NOT EXISTS pay_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  period TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  provider TEXT NOT NULL DEFAULT 'stripe',
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  provider_order TEXT,
  stripe_session_id TEXT,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  stripe_payment_intent TEXT,
  granted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pay_orders_user ON pay_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_pay_orders_sub ON pay_orders(stripe_subscription_id);
CREATE INDEX IF NOT EXISTS idx_pay_orders_pi ON pay_orders(stripe_payment_intent);
CREATE TABLE IF NOT EXISTS pay_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pay_refunds (
  refund_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  processed_at TEXT NOT NULL
);
