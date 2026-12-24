-- Platform auth sessions written by lib/shipsite-auth.mjs (handleShipsiteAuth):
-- id (session id), token_hash (SHA-256 hex of the shipsite_session cookie
-- token), user_sub, user_email, name, picture, expires_at (ISO). Row TTL is
-- enforced by the reader, not by SQLite.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  name TEXT,
  picture TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token_hash ON shipsite_sessions (token_hash);
