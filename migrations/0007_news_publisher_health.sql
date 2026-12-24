-- Persist aggregate outcomes for the News publisher refresh only.
ALTER TABLE news_feed_state ADD COLUMN last_completed_at TEXT;
ALTER TABLE news_feed_state ADD COLUMN total_publishers INTEGER NOT NULL DEFAULT 0;
ALTER TABLE news_feed_state ADD COLUMN successful_publishers INTEGER NOT NULL DEFAULT 0;
ALTER TABLE news_feed_state ADD COLUMN failed_publishers INTEGER NOT NULL DEFAULT 0;
ALTER TABLE news_feed_state ADD COLUMN last_successful_at TEXT;
ALTER TABLE news_feed_state ADD COLUMN health_status TEXT NOT NULL DEFAULT 'unknown'
  CHECK (health_status IN ('unknown', 'healthy', 'partial', 'failed'));
