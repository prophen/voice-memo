CREATE TABLE IF NOT EXISTS daily_digests (
 owner_id TEXT NOT NULL,
 day_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 content TEXT NOT NULL,
 PRIMARY KEY (owner_id, day_key)
);
CREATE TRIGGER IF NOT EXISTS delete_memo_children BEFORE DELETE ON memos BEGIN
 DELETE FROM memo_actions WHERE memo_id = OLD.id;
 DELETE FROM memo_emails WHERE memo_id = OLD.id;
 DELETE FROM daily_digests WHERE owner_id = OLD.owner_id;
 INSERT OR IGNORE INTO cancelled_user_uploads (id, owner_id, audio_key) VALUES (OLD.id, OLD.owner_id, OLD.audio_key);
END;
