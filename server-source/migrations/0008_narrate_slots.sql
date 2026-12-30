-- Short-lived capacity records only. No client identifiers, text or voice.
CREATE TABLE IF NOT EXISTS narrate_slots (
  id TEXT PRIMARY KEY, started INTEGER NOT NULL, finished INTEGER, outcome TEXT
);
CREATE INDEX IF NOT EXISTS narrate_started ON narrate_slots(started);
