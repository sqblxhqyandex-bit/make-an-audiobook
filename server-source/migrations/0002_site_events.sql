-- 0002_site_events.sql
--
-- The measurement record: one row per event the site reports through
-- POST /api/_site/events. Forward and re-runnable; the release path applies it
-- to preview and to production.
--
-- Columns match the route contract:
--   id          'evt_' + 16 lowercase hex characters
--   name        ^[a-z][a-z0-9_]{1,39}$
--   path        the page that reported the event
--   props       a JSON string of a few short values, or NULL
--   occurred_at an ISO-8601 time written by the caller
--   sid         the visit's id in "session" mode after consent, NULL otherwise

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT
);

-- The record is read by time.
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
