CREATE TABLE IF NOT EXISTS story_asset_cleanup (
 project_id TEXT NOT NULL,
 owner_id TEXT NOT NULL,
 asset_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 PRIMARY KEY(project_id,asset_id)
);
-- Remove retired references from the active inventory in the same write as the new revision.
CREATE TRIGGER IF NOT EXISTS retire_story_references AFTER INSERT ON story_revisions
WHEN NEW.revision > 1 BEGIN
 INSERT OR IGNORE INTO story_asset_cleanup(project_id,owner_id,asset_id,kind)
 SELECT p.id,p.owner_id,ref.value,'reference'
 FROM story_projects p JOIN story_revisions old_board ON old_board.project_id=p.id,
 json_each(old_board.storyboard_json,'$.people') person,json_each(person.value,'$.referenceIds') ref
 WHERE p.id=NEW.project_id AND old_board.revision=NEW.revision-1 AND NOT EXISTS (
 SELECT 1 FROM json_each(NEW.storyboard_json,'$.people') current_person,
 json_each(current_person.value,'$.referenceIds') current_ref WHERE current_ref.value=ref.value
 );
 DELETE FROM story_assets WHERE project_id=NEW.project_id AND id IN (
 SELECT asset_id FROM story_asset_cleanup WHERE project_id=NEW.project_id);
END;
