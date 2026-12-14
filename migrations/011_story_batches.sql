-- Keep historical and single-scene reservations in place for rolling releases.
CREATE TABLE IF NOT EXISTS story_batch_requests (
 job_id TEXT NOT NULL REFERENCES story_jobs(id),
 project_id TEXT NOT NULL,
 scene_id TEXT NOT NULL,
 owner_id TEXT NOT NULL,
 day TEXT NOT NULL,
 PRIMARY KEY(job_id,scene_id)
);
CREATE INDEX IF NOT EXISTS story_batch_scene ON story_batch_requests(project_id,scene_id);
CREATE INDEX IF NOT EXISTS story_batch_day ON story_batch_requests(owner_id,day);
CREATE VIEW IF NOT EXISTS story_all_requests AS
 SELECT job_id,project_id,scene_id,owner_id,day FROM story_image_requests
 UNION ALL SELECT job_id,project_id,scene_id,owner_id,day FROM story_batch_requests;
-- Publish a completed group and queue its successor on the new revision atomically.
CREATE TABLE IF NOT EXISTS story_continuations (
 job_id TEXT PRIMARY KEY REFERENCES story_jobs(id),
 board TEXT NOT NULL,
 next_id TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS continue_story AFTER INSERT ON story_continuations BEGIN
 INSERT INTO story_publications(job_id,board) VALUES(NEW.job_id,NEW.board);
 INSERT INTO story_jobs(id,owner_id,project_id,revision,phase,idempotency_key)
 SELECT NEW.next_id,owner_id,project_id,revision+1,phase,idempotency_key FROM story_jobs WHERE id=NEW.job_id;
 DELETE FROM story_continuations WHERE job_id=NEW.job_id;
END;
