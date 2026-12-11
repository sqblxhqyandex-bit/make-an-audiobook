-- 0003_site_events.sql
--
-- Forward, re-runnable guard for the measurement record the Worker writes:
-- shipsite_events (id, name, path, props, occurred_at, sid).
--
-- 0002_site_events.sql already builds this table and copies any rows an earlier
-- shape held into it. This file only creates what is still missing, so applying
-- it to a database that already ran 0002 changes no row, keeps every stored
-- event, and a second run leaves the same rows and indexes behind.

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL DEFAULT '',
  sid TEXT
);

CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS shipsite_events_name ON shipsite_events (name, occurred_at);
