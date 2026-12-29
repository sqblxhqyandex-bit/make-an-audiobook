-- Daily counters for the /api/narrate relay. Only the UTC day, request count
-- and character count are stored; no text, voice or visitor identifiers.
CREATE TABLE IF NOT EXISTS narrate_daily (
  day TEXT PRIMARY KEY NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  characters INTEGER NOT NULL DEFAULT 0
);
