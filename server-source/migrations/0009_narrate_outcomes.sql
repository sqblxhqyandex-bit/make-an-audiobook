-- Per-day relay outcome counters for tuning limits: one row per UTC day and
-- result (ok, error, blocked, skipped, rejected_*). Counts and character
-- totals only; no text, voice or visitor identifiers.
CREATE TABLE IF NOT EXISTS narrate_outcomes (
  day TEXT NOT NULL,
  outcome TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  characters INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, outcome)
);
