-- Production candidate. Apply only to a new, separately configured D1 database after review.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT, name TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('waffo-prod', 'waffo-test')),
  provider_order_id TEXT,
  checkout_session_id TEXT UNIQUE,
  currency TEXT NOT NULL,
  amount_minor INTEGER CHECK (amount_minor IS NULL OR amount_minor >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'refunded')),
  refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (provider, provider_order_id)
);
CREATE TABLE IF NOT EXISTS payment_events (
  provider TEXT NOT NULL CHECK (provider IN ('waffo-prod', 'waffo-test')),
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  refunded_minor INTEGER CHECK (refunded_minor IS NULL OR refunded_minor >= 0),
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (provider, event_type, event_id)
);
CREATE INDEX IF NOT EXISTS orders_user_created ON orders (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS orders_created ON orders (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS payment_events_order ON payment_events (order_id, received_at DESC, event_id DESC);
CREATE INDEX IF NOT EXISTS users_created ON users (created_at DESC, id DESC);
