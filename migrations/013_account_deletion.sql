-- Keep the object key until storage confirms deletion. A signed PUT may
-- still finish for 15 minutes after the memo disappears.
CREATE TABLE IF NOT EXISTS account_audio_cleanup (
 audio_key TEXT PRIMARY KEY,
 due_at INTEGER NOT NULL DEFAULT 0,
 final_at INTEGER NOT NULL DEFAULT (unixepoch() + 3600)
);
CREATE TABLE IF NOT EXISTS account_deletions (
 owner_id TEXT PRIMARY KEY,
 requested_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TRIGGER IF NOT EXISTS prevent_deleted_upload BEFORE INSERT ON memos
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE owner_id=NEW.owner_id)
 OR EXISTS (SELECT 1 FROM account_audio_cleanup WHERE audio_key=NEW.audio_key)
BEGIN
 SELECT RAISE(ABORT, 'Account or recording is being removed');
END;
CREATE TRIGGER IF NOT EXISTS prevent_deleted_avatar BEFORE INSERT ON story_avatars
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE owner_id=NEW.owner_id)
BEGIN
 SELECT RAISE(ABORT, 'Account is being removed');
END;
CREATE TRIGGER IF NOT EXISTS prevent_deleted_digest BEFORE INSERT ON daily_digests
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE owner_id=NEW.owner_id)
BEGIN
 SELECT RAISE(ABORT, 'Account is being removed');
END;
-- Retire the temporary write barrier after in-flight requests expire.
CREATE TRIGGER IF NOT EXISTS retire_deleted_account BEFORE DELETE ON account_deletions BEGIN
 DELETE FROM model_usage WHERE owner_id=OLD.owner_id;
 DELETE FROM memo_emails WHERE owner_id=OLD.owner_id;
 DELETE FROM story_avatar_requests WHERE owner_id=OLD.owner_id;
 DELETE FROM cancelled_user_uploads WHERE owner_id=OLD.owner_id;
END;
-- One statement revokes public links and removes private content. Existing
-- memo/project/avatar triggers queue private story media for cleanup.
CREATE TRIGGER IF NOT EXISTS purge_account AFTER INSERT ON account_deletions BEGIN
 INSERT OR IGNORE INTO account_audio_cleanup(audio_key)
 SELECT audio_key FROM memos WHERE owner_id=NEW.owner_id
 UNION SELECT audio_key FROM cancelled_user_uploads c
 WHERE c.owner_id=NEW.owner_id AND c.audio_key IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM memos m WHERE m.audio_key=c.audio_key AND m.owner_id IS NOT NEW.owner_id);
 DELETE FROM memos WHERE owner_id=NEW.owner_id;
 DELETE FROM cancelled_user_uploads WHERE owner_id=NEW.owner_id;
 DELETE FROM memo_emails WHERE owner_id=NEW.owner_id;
 DELETE FROM daily_digests WHERE owner_id=NEW.owner_id;
 DELETE FROM model_usage WHERE owner_id=NEW.owner_id;
 DELETE FROM story_projects WHERE owner_id=NEW.owner_id;
 DELETE FROM story_alignments WHERE owner_id=NEW.owner_id;
 DELETE FROM story_avatars WHERE owner_id=NEW.owner_id;
 DELETE FROM story_avatar_requests WHERE owner_id=NEW.owner_id;
 DELETE FROM story_image_requests WHERE owner_id=NEW.owner_id;
 DELETE FROM story_batch_requests WHERE owner_id=NEW.owner_id;
 DELETE FROM story_shares WHERE job_id IN (SELECT id FROM story_jobs WHERE owner_id=NEW.owner_id);
 DELETE FROM story_usage WHERE job_id IN (SELECT id FROM story_jobs WHERE owner_id=NEW.owner_id);
 DELETE FROM story_paid_steps WHERE job_id IN (SELECT id FROM story_jobs WHERE owner_id=NEW.owner_id);
 DELETE FROM story_continuations WHERE job_id IN (SELECT id FROM story_jobs WHERE owner_id=NEW.owner_id);
 DELETE FROM story_publications WHERE job_id IN (SELECT id FROM story_jobs WHERE owner_id=NEW.owner_id);
 DELETE FROM story_jobs WHERE owner_id=NEW.owner_id;
END;
-- Keep only a digest of the owner and random device request ID.
CREATE TABLE IF NOT EXISTS account_deletion_receipts (
 digest TEXT PRIMARY KEY,
 confirmed_at INTEGER NOT NULL DEFAULT (unixepoch())
);
