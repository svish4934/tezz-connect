CREATE TABLE IF NOT EXISTS blog_affiliate_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  url TEXT NOT NULL CHECK(length(url) <= 2048),
  image_data TEXT NOT NULL CHECK(length(image_data) <= 180000),
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_blog_affiliate_products_active_position
  ON blog_affiliate_products(active, position);
