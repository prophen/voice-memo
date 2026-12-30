import "server-only";
import { query } from "../db";

const eligible = `j.state='succeeded' AND j.phase='render' AND json_extract(j.render_json,'$.id')=j.id AND p.stale=0 AND p.owner_id=j.owner_id AND NOT EXISTS (SELECT 1 FROM account_age_access a WHERE a.owner_id=j.owner_id)`;
export async function shareVideo(
  owner: string,
  job: string,
  days: 1 | 7 | 30 | null,
) {
  const token = crypto.randomUUID();
  const [row] = await query<{ token: string }>(
    `INSERT INTO story_shares(job_id,token,expires_ms)
 SELECT j.id,?,? FROM story_jobs j JOIN story_projects p ON p.id=j.project_id WHERE j.id=? AND j.owner_id=? AND ${eligible}
 ON CONFLICT(job_id) DO UPDATE SET token=excluded.token,expires_ms=excluded.expires_ms RETURNING token`,
    [token, days ? Date.now() + days * 86400000 : null, job, owner],
  );
  return row?.token;
}
export async function revokeVideo(owner: string, job: string) {
  const rows = await query(
    "DELETE FROM story_shares WHERE job_id=? AND EXISTS(SELECT 1 FROM story_jobs WHERE id=? AND owner_id=?) RETURNING job_id",
    [job, job, owner],
  );
  return rows.length > 0;
}
export function videoLinks(owner: string, project: string) {
  return query<{ job: string; token: string; expires: number | null }>(
    `SELECT j.id AS job,s.token,s.expires_ms AS expires FROM story_shares s JOIN story_jobs j ON s.job_id=j.id JOIN story_projects p ON p.id=j.project_id WHERE j.owner_id=? AND p.id=? AND ${eligible} AND (s.expires_ms IS NULL OR s.expires_ms>?)`,
    [owner, project, Date.now()],
  );
}
export async function sharedVideo(token: string) {
  const [row] = await query<{ job: string; project: string; bytes: number }>(
    `SELECT j.id AS job,p.id AS project,json_extract(j.render_json,'$.bytes') AS bytes FROM story_shares s JOIN story_jobs j ON s.job_id=j.id JOIN story_projects p ON p.id=j.project_id WHERE s.token=? AND ${eligible} AND (s.expires_ms IS NULL OR s.expires_ms>?)`,
    [token, Date.now()],
  );
  return row;
}
