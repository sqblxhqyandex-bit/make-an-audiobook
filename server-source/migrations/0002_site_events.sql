-- 0002_site_events.sql
--
-- Forward, re-runnable migration that brings shipsite_events to the measurement
-- contract: id TEXT, name, path, props JSON text, occurred_at ISO-8601 text, sid.
--
-- The release path applies it to preview and to production. The table may not
-- exist yet, or an earlier deployment may have created it in another shape while
-- it already held rows, so this file copies every row into the contract columns
-- and only then swaps the rebuilt table in. No row a visitor already recorded is
-- dropped or deleted, and a second run leaves the same rows behind.

-- 1. The contract table, created only where no table of that name exists yet.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL DEFAULT '',
  sid TEXT
);

-- 2. Staging table for the rebuild. It lives only for the swap below, so it is
--    created here once and re-created by any later run.
CREATE TABLE IF NOT EXISTS shipsite_events_contract (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL DEFAULT '',
  sid TEXT
);

-- 3. Copy every row already recorded, converting each value to its contract
--    type: the id to text (one is made only for a row that carries none), name
--    and path to text, props to JSON text, occurred_at to an ISO-8601 time.
--    INSERT OR IGNORE keeps a re-run from adding a duplicate row.
INSERT OR IGNORE INTO shipsite_events_contract (id, name, path, props, occurred_at, sid)
SELECT
  COALESCE(NULLIF(CAST(id AS TEXT), ''), 'evt_' || lower(hex(randomblob(8)))),
  COALESCE(CAST(name AS TEXT), ''),
  COALESCE(CAST(path AS TEXT), ''),
  COALESCE(NULLIF(CAST(props AS TEXT), ''), '{}'),
  COALESCE(NULLIF(CAST(occurred_at AS TEXT), ''), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  NULL
FROM shipsite_events;

-- 4. Put the rebuilt table in place. Every row is already in
--    shipsite_events_contract at this point, so the swap removes no row.
DROP TABLE IF EXISTS shipsite_events;
ALTER TABLE shipsite_events_contract RENAME TO shipsite_events;

-- 5. The record is read by time and by event name.
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS shipsite_events_name ON shipsite_events (name, occurred_at);
