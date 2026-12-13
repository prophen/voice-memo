-- One request per image job. Failed or ambiguous deliveries still count toward the cap.
CREATE TABLE IF NOT EXISTS story_image_requests (
 job_id TEXT PRIMARY KEY REFERENCES story_jobs(id),
 project_id TEXT NOT NULL,
 scene_id TEXT NOT NULL,
 owner_id TEXT NOT NULL,
 day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS story_image_scene ON story_image_requests(project_id,scene_id);
CREATE INDEX IF NOT EXISTS story_image_day ON story_image_requests(owner_id,day);
