-- First successful use of a paid Production studio order, by the signed-in
-- account. Support reads this row when reviewing a refund request: a purchase
-- with no row has not generated an audiobook.
CREATE TABLE IF NOT EXISTS studio_usage (
  order_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  first_used_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS studio_usage_user ON studio_usage (user_id);
