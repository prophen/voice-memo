-- The library has its own private object namespace. Projects receive copies.
CREATE TABLE IF NOT EXISTS story_avatars (
 id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 label TEXT NOT NULL,
 folder TEXT NOT NULL UNIQUE,
 bytes INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS story_avatar_owner ON story_avatars(owner_id,created_at);
CREATE TRIGGER IF NOT EXISTS retire_story_avatar AFTER DELETE ON story_avatars BEGIN
 INSERT OR IGNORE INTO story_asset_cleanup(project_id,owner_id,asset_id,kind)
 VALUES(OLD.folder,OLD.owner_id,OLD.id,'reference');
END;
-- Keep reservations independent from approved avatars, including discarded drafts.
CREATE TABLE IF NOT EXISTS story_avatar_requests (
 owner_id TEXT NOT NULL,
 request_id TEXT NOT NULL,
 day TEXT NOT NULL,
 PRIMARY KEY(owner_id,request_id)
);
CREATE INDEX IF NOT EXISTS story_avatar_day ON story_avatar_requests(owner_id,day);
CREATE VIEW IF NOT EXISTS story_daily_images AS
 SELECT owner_id,day FROM story_all_requests
 UNION ALL SELECT owner_id,day FROM story_avatar_requests;
