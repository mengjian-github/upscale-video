-- Upscale Video — initial schema (backend contract, migration 0001_init).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  email TEXT,
  tier TEXT NOT NULL DEFAULT 'free',
  credits_remaining INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS usage_counters (
  subject TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  period TEXT NOT NULL,
  credits_used INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_usage_subject_period ON usage_counters(subject_id, period);
CREATE TABLE IF NOT EXISTS cloud_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL,
  provider_prediction_id TEXT,
  output_url TEXT,
  credits_charged INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cloud_jobs_user ON cloud_jobs(user_id);
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY NOT NULL DEFAULT ('msg_' || lower(hex(randomblob(8)))),
  path TEXT NOT NULL DEFAULT '/contact/',
  payload TEXT,
  name TEXT,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_email_time ON shipsite_contact_messages(email, created_at);
-- Aggregate, identifier-free product events (the kit's POST /api/_site/events).
CREATE TABLE IF NOT EXISTS shipsite_event_counts (
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (name, path)
);
-- Per-event record (migration 0004_events_log): one row per reported event.
CREATE TABLE IF NOT EXISTS shipsite_events (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL,
 props TEXT NOT NULL, occurred_at TEXT NOT NULL, sid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred ON shipsite_events(occurred_at);
