-- Aggregate, identifier-free product events (the kit's POST /api/_site/events).
CREATE TABLE IF NOT EXISTS shipsite_event_counts (
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (name, path)
);
