CREATE TABLE IF NOT EXISTS story_projects (
 id TEXT PRIMARY KEY,
 schema_version INTEGER NOT NULL DEFAULT 1,
 owner_id TEXT NOT NULL,
 memo_id TEXT NOT NULL,
 source_revision TEXT NOT NULL,
 duration_ms INTEGER NOT NULL,
 settings_json TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0,
 stale INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS story_source ON story_projects(memo_id, owner_id);

CREATE TABLE IF NOT EXISTS story_revisions (
 project_id TEXT NOT NULL REFERENCES story_projects(id),
 revision INTEGER NOT NULL,
 storyboard_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(project_id, revision)
);
CREATE TRIGGER IF NOT EXISTS immutable_story_revision BEFORE UPDATE ON story_revisions BEGIN
 SELECT RAISE(ABORT, 'Immutable storyboard');
END;

CREATE TABLE IF NOT EXISTS story_assets (
 project_id TEXT NOT NULL REFERENCES story_projects(id),
 id TEXT NOT NULL,
 revision INTEGER NOT NULL,
 manifest_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(project_id, id)
);

CREATE TABLE IF NOT EXISTS story_jobs (
 id TEXT PRIMARY KEY,
 schema_version INTEGER NOT NULL DEFAULT 1,
 owner_id TEXT NOT NULL,
 project_id TEXT NOT NULL,
 revision INTEGER NOT NULL,
 phase TEXT NOT NULL CHECK(phase IN ('align','plan','generate','render')),
 idempotency_key TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','succeeded','failed','cancelled')),
 attempt INTEGER NOT NULL DEFAULT 0,
 heartbeat_ms INTEGER,
 lease_until_ms INTEGER,
 error_code TEXT,
 render_json TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(project_id, revision, phase, idempotency_key)
);
CREATE TABLE IF NOT EXISTS story_usage (
 job_id TEXT NOT NULL REFERENCES story_jobs(id),
 event_id TEXT NOT NULL,
 usage_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(job_id, event_id)
);

CREATE TABLE IF NOT EXISTS story_cleanup (
 project_id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TRIGGER IF NOT EXISTS advance_story_revision AFTER INSERT ON story_revisions BEGIN
 UPDATE story_projects SET revision = NEW.revision WHERE id = NEW.project_id;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_story_jobs AFTER UPDATE OF revision, stale ON story_projects BEGIN
 UPDATE story_jobs SET state = 'cancelled', lease_until_ms = NULL, heartbeat_ms = NULL
 WHERE project_id = NEW.id AND state IN ('queued','running');
END;
CREATE TRIGGER IF NOT EXISTS stale_story_source AFTER UPDATE ON memos
WHEN OLD.updated_at IS NOT NEW.updated_at OR OLD.audio_key IS NOT NEW.audio_key
 OR OLD.duration_ms IS NOT NEW.duration_ms OR OLD.transcript IS NOT NEW.transcript
 OR OLD.status IS NOT NEW.status OR OLD.owner_id IS NOT NEW.owner_id
BEGIN
 UPDATE story_projects SET stale = 1 WHERE memo_id = OLD.id AND owner_id = OLD.owner_id;
END;

-- Keep job tombstones and metering, but remove all private manifests and output metadata.
CREATE TRIGGER IF NOT EXISTS delete_story_project BEFORE DELETE ON story_projects BEGIN
 INSERT INTO story_cleanup(project_id, owner_id) VALUES(OLD.id, OLD.owner_id);
 UPDATE story_jobs SET state = 'cancelled', lease_until_ms = NULL, heartbeat_ms = NULL
 WHERE project_id = OLD.id AND state IN ('queued','running');
 UPDATE story_jobs SET render_json = NULL WHERE project_id = OLD.id;
 DELETE FROM story_assets WHERE project_id = OLD.id;
 DELETE FROM story_revisions WHERE project_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS delete_memo_stories BEFORE DELETE ON memos BEGIN
 DELETE FROM story_projects WHERE memo_id = OLD.id AND owner_id = OLD.owner_id;
END;
