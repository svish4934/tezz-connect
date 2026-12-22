CREATE TABLE IF NOT EXISTS news_items (id TEXT PRIMARY KEY,title TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',source_name TEXT NOT NULL,article_url TEXT NOT NULL UNIQUE,published_at TEXT NOT NULL,category TEXT NOT NULL,fetched_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_news_items_published ON news_items(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_items_category_published ON news_items(category,published_at DESC);
