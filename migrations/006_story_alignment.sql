CREATE TABLE IF NOT EXISTS story_alignments (
 memo_id TEXT NOT NULL REFERENCES memos(id),
 owner_id TEXT NOT NULL,
 source_revision TEXT NOT NULL,
 alignment_json TEXT NOT NULL,
 PRIMARY KEY(memo_id,owner_id)
);
CREATE TRIGGER IF NOT EXISTS delete_story_alignment BEFORE DELETE ON memos BEGIN
 DELETE FROM story_alignments WHERE memo_id = OLD.id AND owner_id = OLD.owner_id;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_story_alignment AFTER UPDATE ON memos
WHEN OLD.updated_at IS NOT NEW.updated_at OR OLD.audio_key IS NOT NEW.audio_key
 OR OLD.audio_bytes IS NOT NEW.audio_bytes OR OLD.audio_content_type IS NOT NEW.audio_content_type
 OR OLD.duration_ms IS NOT NEW.duration_ms OR OLD.transcript IS NOT NEW.transcript
 OR OLD.status IS NOT NEW.status OR OLD.owner_id IS NOT NEW.owner_id
BEGIN
 DELETE FROM story_alignments WHERE memo_id = OLD.id AND owner_id = OLD.owner_id;
END;
