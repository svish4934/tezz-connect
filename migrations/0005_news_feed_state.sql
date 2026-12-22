CREATE TABLE IF NOT EXISTS news_feed_state (id INTEGER PRIMARY KEY CHECK (id = 1), last_attempt_at TEXT NOT NULL);
