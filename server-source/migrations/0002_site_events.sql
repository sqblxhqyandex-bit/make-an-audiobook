-- 0002_site_events.sql
--
-- The measurement record behind POST /api/_site/events: one row per event the
-- site reports. The Worker writes id ('evt_' + 16 lowercase hex characters),
-- name, path, props and occurred_at; occurred_at is an ISO-8601 time written by
-- the caller, props JSON object text of a few short values, or null. sid is the
-- visit's id: present only in the "session" measurement mode, after the
-- visitor's consent, and empty otherwise.
--
-- Forward and re-runnable: applying it again to the same database changes
-- nothing, and this is the only migration that defines shipsite_events.

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT
);

-- The record is read by time, and by event name within a time range.
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS shipsite_events_name ON shipsite_events (name, occurred_at);
