CREATE INDEX IF NOT EXISTS story_due ON story_jobs(state,lease_until_ms,created_at);
CREATE INDEX IF NOT EXISTS story_account_jobs ON story_jobs(owner_id,created_at);
-- A job completion and its immutable revision must be visible together.
CREATE TABLE IF NOT EXISTS story_publications (
 job_id TEXT PRIMARY KEY REFERENCES story_jobs(id),
 board TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS publish_story AFTER INSERT ON story_publications BEGIN
 UPDATE story_jobs SET state='succeeded',heartbeat_ms=NULL,lease_until_ms=NULL WHERE id=NEW.job_id;
 INSERT INTO story_revisions(project_id,revision,storyboard_json)
 SELECT project_id,revision+1,NEW.board FROM story_jobs WHERE id=NEW.job_id;
 DELETE FROM story_publications WHERE job_id=NEW.job_id;
END;
CREATE TABLE IF NOT EXISTS story_paid_steps (
 job_id TEXT NOT NULL REFERENCES story_jobs(id),
 phase TEXT NOT NULL,
 PRIMARY KEY(job_id,phase)
);
