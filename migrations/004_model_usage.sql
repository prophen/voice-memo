CREATE TABLE IF NOT EXISTS model_usage (
  owner_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  operations INTEGER NOT NULL
);
