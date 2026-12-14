CREATE TABLE IF NOT EXISTS story_shares (
 job_id TEXT PRIMARY KEY REFERENCES story_jobs(id),
 token TEXT NOT NULL UNIQUE,
 expires_ms INTEGER
);
CREATE TRIGGER IF NOT EXISTS revoke_story_links BEFORE DELETE ON story_projects BEGIN
 DELETE FROM story_shares WHERE job_id IN (SELECT id FROM story_jobs WHERE project_id=OLD.id);
END;
CREATE TRIGGER IF NOT EXISTS revoke_stale_links AFTER UPDATE OF stale ON story_projects
WHEN NEW.stale=1 BEGIN
 DELETE FROM story_shares WHERE job_id IN (SELECT id FROM story_jobs WHERE project_id=NEW.id);
END;
CREATE TABLE IF NOT EXISTS story_scan (
 id INTEGER PRIMARY KEY CHECK(id=1),
 cursor TEXT NOT NULL
);
