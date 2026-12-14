import "server-only";
import { z } from "zod";
import { query } from "../db";
import { mediaPath, mediaRequest } from "./story-media";

async function erase(path: string) {
  const result = await mediaRequest(path, {
    method: "DELETE",
    signal: AbortSignal.timeout(10000),
  });
  if (result.status !== 204) throw Error("Cleanup pending");
}
const scan = z.object({
  cursor: z.string(),
  keys: z.array(z.string()).max(20),
});
async function reconcile() {
  const [current] = await query<{ cursor: string }>(
    "SELECT cursor FROM story_scan WHERE id=1",
    [],
  );
  const response = await mediaRequest(
    "/private/scan?cursor=" + encodeURIComponent(current?.cursor ?? ""),
  );
  if (!response.ok) throw Error("Inventory unavailable");
  const page = scan.parse(await response.json());
  for (const key of page.keys) {
    const match =
      /^story-videos\/([a-f0-9-]{36})\/(input|video|visual|reference)\/([a-f0-9-]{36})(\.json)?$/.exec(
        key,
      );
    if (!match) continue;
    const project = z.uuid().parse(match[1]),
      id = z.uuid().parse(match[3]);
    const kind = z
      .enum(["input", "video", "visual", "reference"])
      .parse(match[2]);
    if (kind === "input" || kind === "video") {
      const [job] = await query<{ state: string }>(
        "SELECT state FROM story_jobs WHERE project_id=? AND id=? AND EXISTS(SELECT 1 FROM story_projects WHERE id=? AND stale=0)",
        [project, id, project],
      );
      if (
        job &&
        (job.state === "queued" ||
          job.state === "running" ||
          (kind === "video" && job.state === "succeeded"))
      )
        continue;
      await erase(
        "/private/" +
          project +
          "/" +
          (kind === "input" ? "render" : "video") +
          "/" +
          id,
      );
    } else {
      // Retry abandoned uploads and superseded images after the inventory grace period.
      const [live] = await query(
        `SELECT 1 FROM story_projects p JOIN story_revisions r ON r.project_id=p.id AND r.revision=p.revision
 WHERE p.id=? AND p.stale=0 AND instr(r.storyboard_json,?)>0
 UNION ALL SELECT 1 FROM story_avatars WHERE folder=? AND id=? AND ?='reference'`,
        [project, id, project, id, kind],
      );
      if (live) continue;
      await erase(mediaPath(project, kind, id));
      await query("DELETE FROM story_assets WHERE project_id=? AND id=?", [
        project,
        id,
      ]);
    }
  }
  await query(
    "INSERT INTO story_scan(id,cursor) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor",
    [page.cursor],
  );
}

export async function cleanupStories() {
  await query(
    "DELETE FROM story_projects WHERE id IN (SELECT id FROM story_projects WHERE stale=1 LIMIT 5)",
    [],
  );
  const projects = await query<{ project_id: string }>(
    "SELECT project_id FROM story_cleanup ORDER BY requested_at LIMIT 3",
    [],
  );
  const refs = await query<{ project_id: string; asset_id: string }>(
    "SELECT project_id,asset_id FROM story_asset_cleanup LIMIT 5",
    [],
  );
  const results = await Promise.allSettled([
    ...projects.map(async (p) => {
      await erase("/private/" + z.uuid().parse(p.project_id));
      await query("DELETE FROM story_cleanup WHERE project_id=?", [
        p.project_id,
      ]);
    }),
    ...refs.map(async (ref) => {
      await erase(mediaPath(ref.project_id, "reference", ref.asset_id));
      await query(
        "DELETE FROM story_asset_cleanup WHERE project_id=? AND asset_id=?",
        [ref.project_id, ref.asset_id],
      );
    }),
    reconcile(),
  ]);
  if (results.some((r) => r.status === "rejected"))
    throw Error("Story cleanup pending");
}
