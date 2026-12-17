-- 0004_guest_messages.sql
--
-- Visitor feedback submitted through POST /api/messages. The Worker stores the
-- selected category, message content, optional contact, page path, creation time,
-- and only a salted IP hash for rate limiting; raw IP addresses are never stored.
--
-- Forward and re-runnable: applying it again to the same database changes nothing.

CREATE TABLE IF NOT EXISTS guest_messages (
  id TEXT PRIMARY KEY NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bug', 'suggestion', 'other')),
  content TEXT NOT NULL,
  contact TEXT,
  page_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ip_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS guest_messages_ip_created ON guest_messages (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS guest_messages_created ON guest_messages (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS guest_messages_category_created ON guest_messages (category, created_at DESC, id DESC);
