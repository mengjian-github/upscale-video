-- Per-event record for the measurement kit's POST /api/_site/events:
-- one row per reported event (id "evt_" + 16 hex), beside the aggregate counts.
-- Matches the table already provisioned on this site's D1 databases.
CREATE TABLE IF NOT EXISTS shipsite_events (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL,
 props TEXT NOT NULL, occurred_at TEXT NOT NULL, sid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred ON shipsite_events(occurred_at);
