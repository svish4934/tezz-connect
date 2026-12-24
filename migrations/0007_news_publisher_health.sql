-- Persist aggregate outcomes from the most recently completed publisher refresh.
-- A successful feed with zero inserted stories still increments publisher_success_count.
ALTER TABLE news_feed_state ADD COLUMN publisher_count INTEGER NOT NULL DEFAULT 0 CHECK (publisher_count >= 0);
ALTER TABLE news_feed_state ADD COLUMN publisher_success_count INTEGER NOT NULL DEFAULT 0 CHECK (publisher_success_count >= 0);
ALTER TABLE news_feed_state ADD COLUMN publisher_failure_count INTEGER NOT NULL DEFAULT 0 CHECK (publisher_failure_count >= 0);
ALTER TABLE news_feed_state ADD COLUMN last_completed_at TEXT;
ALTER TABLE news_feed_state ADD COLUMN last_success_at TEXT;
