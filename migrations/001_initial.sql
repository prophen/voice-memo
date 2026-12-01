CREATE TABLE IF NOT EXISTS memos (
 id TEXT PRIMARY KEY,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK (status IN ('uploading','processing','ready','error')),
 error TEXT,
 audio_key TEXT NOT NULL,
 audio_content_type TEXT,
 audio_bytes INTEGER,
 duration_ms INTEGER,
 transcript TEXT,
 title TEXT,
 summary TEXT,
 tags_json TEXT NOT NULL DEFAULT '[]',
 pull_quote TEXT,
 mood TEXT,
 energy TEXT,
 share_token TEXT UNIQUE,
 embedding_json TEXT
);
CREATE INDEX IF NOT EXISTS memos_created_at ON memos(created_at DESC);
CREATE INDEX IF NOT EXISTS memos_status ON memos(status);
CREATE TABLE IF NOT EXISTS memo_actions (
 id TEXT PRIMARY KEY,
 memo_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK (kind IN ('todo','x_post','blog_outline')),
 content TEXT NOT NULL,
 created_at TEXT NOT NULL,
 FOREIGN KEY (memo_id) REFERENCES memos(id)
);
CREATE INDEX IF NOT EXISTS memo_actions_memo ON memo_actions(memo_id,kind);
CREATE TABLE IF NOT EXISTS ask_turns (
 id TEXT PRIMARY KEY,
 created_at TEXT NOT NULL,
 question TEXT NOT NULL,
 answer TEXT NOT NULL,
 source_memo_ids_json TEXT NOT NULL,
 tts_audio_key TEXT
);

-- A discarded recording ID is never reused, even during storage cleanup.
CREATE TABLE IF NOT EXISTS cancelled_uploads (id TEXT PRIMARY KEY, audio_key TEXT);
