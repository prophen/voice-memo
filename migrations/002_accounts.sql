-- owner_id is added by the migration runner after inspecting table_info.
CREATE INDEX IF NOT EXISTS memos_owner_created ON memos(owner_id, created_at DESC);
CREATE TABLE IF NOT EXISTS cancelled_user_uploads (
 id TEXT NOT NULL,
 owner_id TEXT NOT NULL,
 audio_key TEXT,
 PRIMARY KEY(id, owner_id)
);
CREATE TABLE IF NOT EXISTS memo_emails (
 id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 memo_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'sending'
);
CREATE INDEX IF NOT EXISTS memo_emails_owner_time ON memo_emails(owner_id, created_at);
