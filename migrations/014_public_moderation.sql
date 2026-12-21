CREATE TABLE IF NOT EXISTS publication_blocks (
 owner_id TEXT PRIMARY KEY NOT NULL,
 blocked_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS memo_reports (
 id TEXT PRIMARY KEY NOT NULL,
 memo_id TEXT NOT NULL REFERENCES memos(id),
 reason TEXT NOT NULL,
 reported_at INTEGER NOT NULL DEFAULT (unixepoch()),
 removed INTEGER NOT NULL DEFAULT 0,
 notified INTEGER NOT NULL DEFAULT 0,
 link TEXT,
 UNIQUE(memo_id, link, reason)
);
CREATE TRIGGER IF NOT EXISTS forget_revoked_report_link AFTER UPDATE OF share_token ON memos
WHEN OLD.share_token IS NOT NULL AND OLD.share_token IS NOT NEW.share_token BEGIN
 UPDATE memo_reports SET link=NULL WHERE memo_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS clear_memo_reports BEFORE DELETE ON memos BEGIN
 DELETE FROM memo_reports WHERE memo_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS clear_publication_block AFTER INSERT ON account_deletions BEGIN
 DELETE FROM publication_blocks WHERE owner_id=NEW.owner_id;
END;
CREATE TRIGGER IF NOT EXISTS remove_reported_memo_link AFTER UPDATE OF removed ON memo_reports
WHEN NEW.removed=1 BEGIN
 UPDATE memos SET share_token=NULL WHERE id=NEW.memo_id;
END;
CREATE TRIGGER IF NOT EXISTS revoke_blocked_links AFTER INSERT ON publication_blocks BEGIN
 UPDATE memos SET share_token=NULL WHERE owner_id=NEW.owner_id;
 DELETE FROM story_shares WHERE job_id IN (SELECT id FROM story_jobs WHERE owner_id=NEW.owner_id);
END;
CREATE TRIGGER IF NOT EXISTS prevent_blocked_story_link BEFORE INSERT ON story_shares
WHEN EXISTS (SELECT 1 FROM story_jobs j JOIN publication_blocks b ON b.owner_id=j.owner_id WHERE j.id=NEW.job_id)
BEGIN
 SELECT RAISE(IGNORE);
END;
CREATE TRIGGER IF NOT EXISTS prevent_blocked_memo_link BEFORE UPDATE OF share_token ON memos
WHEN NEW.share_token IS NOT NULL AND (
 EXISTS (SELECT 1 FROM publication_blocks WHERE owner_id=NEW.owner_id)
 OR EXISTS (SELECT 1 FROM memo_reports WHERE memo_id=NEW.id AND removed=1)
) BEGIN
 SELECT RAISE(IGNORE);
END;
