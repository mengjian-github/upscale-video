-- 0005: cloud AI jobs (backend-contract.md). The four /api/ai/jobs routes
-- are the only metered ones; this project has no R2 bucket, so the source and
-- output objects ride in these rows as base64 (VIDEO_B64_MAX in worker.mjs).
CREATE TABLE IF NOT EXISTS ai_jobs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  status TEXT NOT NULL,
  resolution TEXT NOT NULL,
  fps INTEGER NOT NULL,
  duration_seconds REAL NOT NULL,
  billed_seconds INTEGER NOT NULL,
  source_b64 TEXT,
  source_type TEXT,
  source_token_hash TEXT,
  source_token_expires_at INTEGER,
  output_b64 TEXT,
  output_type TEXT,
  output_bytes INTEGER,
  provider_prediction_id TEXT,
  error_code TEXT,
  idempotency_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_jobs_account ON ai_jobs(account_id, created_at);
CREATE INDEX IF NOT EXISTS ai_jobs_status ON ai_jobs(status);
CREATE UNIQUE INDEX IF NOT EXISTS ai_jobs_idem ON ai_jobs(account_id, idempotency_key);
CREATE TABLE IF NOT EXISTS ai_usage (
  account_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  seconds_reserved INTEGER NOT NULL DEFAULT 0,
  seconds_used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(account_id, period_key)
);
