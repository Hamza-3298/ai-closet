CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  aesthetic TEXT NOT NULL DEFAULT 'Smart Casual',
  preferred_fit TEXT NOT NULL DEFAULT 'Regular',
  favorite_colors TEXT NOT NULL DEFAULT '["Black","White","Beige"]',
  budget_tier TEXT NOT NULL DEFAULT 'Mid-Range',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clothing_items (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_clothing_user_updated
  ON clothing_items (user_id, updated_at);

CREATE TABLE IF NOT EXISTS outfits (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_outfits_user_updated
  ON outfits (user_id, updated_at);

CREATE TABLE IF NOT EXISTS try_ons (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tryons_user_updated
  ON try_ons (user_id, updated_at);
