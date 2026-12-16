ALTER TABLE shipsite_contact_messages RENAME TO legacy_contact_messages;
DROP INDEX IF EXISTS idx_contact_email_time;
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
-- Keep submissions from the previous Worker readable during rollout.
CREATE TRIGGER IF NOT EXISTS contact_fill_payload AFTER INSERT ON shipsite_contact_messages
WHEN NEW.payload IS NULL BEGIN
  UPDATE shipsite_contact_messages SET payload = json_object('name', NEW.name, 'email', NEW.email, 'message', NEW.message) WHERE id = NEW.id;
END;
INSERT INTO shipsite_contact_messages (name, email, message, created_at)
SELECT name, email, message, created_at FROM legacy_contact_messages;
DROP TABLE legacy_contact_messages;
