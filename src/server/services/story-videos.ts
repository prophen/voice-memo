import { unlimitedImages } from "./model-usage";
import "server-only";
import { z } from "zod";
import { changedScenes } from "~/lib/story-people";
import * as video from "~/lib/story-video";
import { query } from "../db";

const jobFields = `schema_version AS version, id, project_id AS projectId, revision, phase,
 idempotency_key AS idempotencyKey, state, attempt, heartbeat_ms AS heartbeatMs,
 lease_until_ms AS leaseUntilMs, error_code AS error, render_json AS output`;
type JobRow = { output: string | null };
function readJob(row: JobRow | undefined) {
  return row
    ? video.job.parse({
        ...row,
        output: row.output && video.render.parse(JSON.parse(row.output)),
      })
    : null;
}
const currentJob = `owner_id = ? AND id = ? AND EXISTS (
 SELECT 1 FROM story_projects p WHERE p.id=story_jobs.project_id
 AND p.owner_id=story_jobs.owner_id AND p.revision=story_jobs.revision AND p.stale=0)`;
const leaseMs = 60_000;
// A completion notification can interrupt the render polling delay only.
// It must never steal the lease of a dispatcher already handling this job.
export const renderPollMs = 15_000;
const attemptNumber = z.int().positive();
const outcome = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("failed"), error: video.failure }),
  z.strictObject({
    state: z.literal("succeeded"),
    output: video.render.optional(),
  }),
]);

// Bind only the authenticated account from the server context.
export function storyVideos(ownerId: string) {
  z.string().min(1).parse(ownerId);
  async function get(projectId: string) {
    const [row] = await query<{ settings: string }>(
      `SELECT schema_version AS version,id,memo_id AS memoId, source_revision AS sourceRevision,
 duration_ms AS durationMs, revision, settings_json AS settings FROM story_projects
 WHERE owner_id=? AND id=? AND stale=0`,
      [ownerId, projectId],
    );
    return row
      ? video.project.parse({
          ...row,
          settings: video.settings.parse(JSON.parse(row.settings)),
        })
      : null;
  }
  async function assets(projectId: string) {
    const rows = await query<{ manifest_json: string }>(
      `SELECT manifest_json FROM story_assets a JOIN story_projects p ON p.id=a.project_id
 WHERE p.owner_id=? AND p.id=? AND p.stale=0`,
      [ownerId, projectId],
    );
    return rows.map((row) => video.asset.parse(JSON.parse(row.manifest_json)));
  }
  async function load(projectId: string, revision: number) {
    const [row] = await query<{ storyboard_json: string }>(
      `SELECT storyboard_json FROM story_revisions r JOIN story_projects p ON p.id=r.project_id
 WHERE p.owner_id=? AND p.id=? AND p.stale=0 AND r.revision=?`,
      [ownerId, projectId, revision],
    );
    return row ? video.storyboard.parse(JSON.parse(row.storyboard_json)) : null;
  }
  async function getJob(id: string) {
    const [row] = await query<JobRow>(
      `SELECT ${jobFields} FROM story_jobs
 WHERE owner_id=? AND id=? AND EXISTS (SELECT 1 FROM story_projects p WHERE p.id=story_jobs.project_id AND p.owner_id=?)`,
      [ownerId, id, ownerId],
    );
    return readJob(row);
  }
  return {
    get,
    assets,
    getJob,
    async list(memoId: string) {
      const rows = await query<{ id: string }>(
        `SELECT id FROM story_projects WHERE owner_id=? AND memo_id=? AND stale=0 ORDER BY created_at DESC,rowid DESC LIMIT 20`,
        [ownerId, memoId],
      );
      return rows.map((r) => r.id);
    },
    async jobs(projectId: string) {
      const rows = await query<JobRow>(
        `SELECT ${jobFields} FROM story_jobs WHERE owner_id=? AND project_id=? AND EXISTS(SELECT 1 FROM story_projects p WHERE p.owner_id=? AND p.id=story_jobs.project_id AND p.stale=0)
 AND (render_json IS NOT NULL OR rowid IN (SELECT rowid FROM story_jobs WHERE project_id=? AND owner_id=? ORDER BY rowid DESC LIMIT 50))
 ORDER BY rowid DESC`,
        [ownerId, projectId, ownerId, projectId, ownerId],
      );
      return rows.map((r) => readJob(r)!);
    },
    async create(
      memoId: string,
      input: z.input<typeof video.settings>,
      requestId: string = crypto.randomUUID(),
    ) {
      const settings = video.settings.parse(input);
      const [memo] = await query<{ duration_ms: number; updated_at: string }>(
        `SELECT duration_ms,updated_at FROM memos
 WHERE owner_id=? AND id=? AND status='ready' AND transcript IS NOT NULL`,
        [ownerId, z.uuid().parse(memoId)],
      );
      if (!memo) return null;
      // A longer recording needs a chosen part. The video's duration is the
      // part's length; its timings start at the part's start.
      const part = settings.clip;
      const durationMs = part ? part.endMs - part.startMs : memo.duration_ms;
      if (
        part
          ? part.endMs > memo.duration_ms
          : memo.duration_ms > video.maxDurationMs
      )
        return null;
      const project = video.project.parse({
        version: 1,
        id: z.uuid().parse(requestId),
        memoId,
        sourceRevision: memo.updated_at,
        durationMs,
        revision: 0,
        settings,
      });
      const [saved] = await query(
        `INSERT INTO story_projects(id,owner_id,memo_id,source_revision,duration_ms,settings_json)
 SELECT ?,owner_id,id,updated_at,?,? FROM memos WHERE owner_id=? AND id=? AND status='ready'
 AND updated_at=? AND duration_ms=? AND transcript IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM story_jobs WHERE project_id=?)
 AND NOT EXISTS(SELECT 1 FROM story_cleanup WHERE project_id=?)
 AND (SELECT COUNT(*) FROM story_projects WHERE memo_id=? AND owner_id=? AND stale=0)<20
 ON CONFLICT(id) DO NOTHING RETURNING id`,
        [
          project.id,
          project.durationMs,
          JSON.stringify(settings),
          ownerId,
          memoId,
          project.sourceRevision,
          memo.duration_ms,
          project.id,
          project.id,
          memoId,
          ownerId,
        ],
      );
      if (saved) return project;
      const previous = await get(project.id);
      return previous?.memoId === memoId &&
        JSON.stringify(previous.settings) === JSON.stringify(settings)
        ? previous
        : null;
    },
    async remove(projectId: string) {
      const rows = await query(
        "DELETE FROM story_projects WHERE owner_id=? AND id=? RETURNING id",
        [ownerId, projectId],
      );
      return rows.length === 1;
    },
    async registerAsset(
      projectId: string,
      expected: number,
      input: z.input<typeof video.asset>,
    ) {
      const manifest = video.asset.parse(input);
      const rows = await query(
        `INSERT INTO story_assets(project_id,id,revision,manifest_json)
 SELECT id,?,revision,? FROM story_projects WHERE owner_id=? AND id=? AND revision=? AND stale=0
 AND (SELECT count(*) FROM story_assets WHERE project_id=? AND (?=0 OR json_extract(manifest_json,'$.kind') <> 'illustration')) < ?
 ON CONFLICT DO NOTHING RETURNING id`,
        [
          manifest.id,
          JSON.stringify(manifest),
          ownerId,
          projectId,
          expected,
          projectId,
          Number(unlimitedImages(ownerId)),
          video.maxAssets,
        ],
      );
      return rows.length === 1;
    },
    async save(
      projectId: string,
      expected: number,
      input: z.input<typeof video.storyboard>,
      { keepIllustrations = false } = {},
    ) {
      const board = video.storyboard.parse(input);
      const manifests = new Map(
        (await assets(projectId)).map((a) => [a.id, a]),
      );
      const previous = expected > 0 ? await load(projectId, expected) : null;
      if (previous) {
        const stale = new Set(
          changedScenes(previous, board, keepIllustrations),
        );
        for (const scene of board.scenes) {
          if (stale.has(scene.id))
            scene.assetIds = scene.assetIds.filter(
              (id) => manifests.get(id)?.kind !== "illustration",
            );
        }
      }
      for (const person of board.people) {
        for (const id of person.referenceIds) {
          const a = manifests.get(id);
          if (a?.kind !== "reference" || a.personId !== person.id)
            throw new Error("Invalid person reference");
        }
      }
      for (const scene of board.scenes) {
        for (const id of scene.assetIds) {
          const a = manifests.get(id);
          if (
            !a ||
            a.kind === "reference" ||
            (a.kind === "illustration" && a.sceneId !== scene.id)
          )
            throw new Error("Invalid scene asset");
        }
      }
      // The INSERT and revision-advance trigger are a single compare-and-set.
      const [row] = await query<{ revision: number }>(
        `INSERT INTO story_revisions(project_id,revision,storyboard_json)
 SELECT id,revision+1,? FROM story_projects WHERE owner_id=? AND id=? AND revision=? AND duration_ms=? AND stale=0
 AND ((revision>0 AND ?=0) OR NOT EXISTS (SELECT 1 FROM story_jobs WHERE project_id=story_projects.id AND state IN ('queued','running'))) RETURNING revision`,
        [
          JSON.stringify(board),
          ownerId,
          projectId,
          expected,
          board.durationMs,
          Number(keepIllustrations),
        ],
      );
      return row?.revision ?? null;
    },
    load,
    async enqueue(input: z.input<typeof video.jobRequest>, exclusive = false) {
      const { projectId, revision, phase, idempotencyKey } =
        video.jobRequest.parse(input);
      const [row] = await query<JobRow>(
        `INSERT INTO story_jobs(id,owner_id,project_id,revision,phase,idempotency_key)
 SELECT ?,owner_id,id,revision,?,? FROM story_projects WHERE owner_id=? AND id=? AND revision=? AND stale=0
 AND (?=0 OR EXISTS(SELECT 1 FROM story_jobs j WHERE j.project_id=story_projects.id AND j.revision=story_projects.revision AND j.phase=? AND j.idempotency_key=?) OR (
 NOT EXISTS(SELECT 1 FROM story_jobs j WHERE j.project_id=story_projects.id AND j.state IN ('queued','running'))
 AND (SELECT COUNT(*) FROM story_jobs j WHERE j.owner_id=story_projects.owner_id AND j.state IN ('queued','running'))<2
 AND (?=1 OR (SELECT COUNT(DISTINCT CASE WHEN j.idempotency_key LIKE 'batch.%' THEN j.project_id||j.idempotency_key ELSE j.id END) FROM story_jobs j WHERE j.owner_id=story_projects.owner_id AND j.created_at>=date('now') AND j.phase=?) < ?)))
 ON CONFLICT(project_id,revision,phase,idempotency_key) DO UPDATE SET id=id
 RETURNING ${jobFields}`,
        [
          crypto.randomUUID(),
          phase,
          idempotencyKey,
          ownerId,
          projectId,
          revision,
          Number(exclusive),
          phase,
          idempotencyKey,
          Number(phase === "generate" && unlimitedImages(ownerId)),
          phase,
          phase === "render" ? 5 : 30,
        ],
      );
      return readJob(row);
    },
    async publish(
      task: z.infer<typeof video.job>,
      board: z.infer<typeof video.storyboard>,
      continueBatch = false,
    ) {
      if (
        continueBatch &&
        (task.phase !== "generate" || !task.idempotencyKey.startsWith("batch."))
      )
        return false;
      const valid = video.storyboard.parse(board);
      const rows = await query(
        `INSERT INTO ${continueBatch ? "story_continuations(job_id,board,next_id)" : "story_publications(job_id,board)"} SELECT id,?${continueBatch ? ",?" : ""} FROM story_jobs WHERE ${currentJob}
      AND project_id=? AND revision=? AND state='running' AND phase IN ('plan','generate') AND attempt=? AND lease_until_ms>?
      AND EXISTS(SELECT 1 FROM story_projects p WHERE p.id=story_jobs.project_id AND p.duration_ms=?) RETURNING job_id`,
        [
          JSON.stringify(valid),
          ...(continueBatch ? [crypto.randomUUID()] : []),
          ownerId,
          task.id,
          task.projectId,
          task.revision,
          task.attempt,
          Date.now(),
          valid.durationMs,
        ],
      );
      return rows.length === 1;
    },
    async defer(task: z.infer<typeof video.job>, ms: number) {
      const now = Date.now();
      await query(
        `UPDATE story_jobs SET heartbeat_ms=?,lease_until_ms=? WHERE ${currentJob} AND state='running' AND attempt=? AND lease_until_ms>?`,
        [now, now + ms, ownerId, task.id, task.attempt, now],
      );
    },
    async claim(id: string, lease = leaseMs, completedRender = false) {
      const now = Date.now();
      const [row] = await query<JobRow>(
        `UPDATE story_jobs SET state='running',attempt=attempt+1,heartbeat_ms=?,lease_until_ms=?
 WHERE ${currentJob} AND ${completedRender ? "phase='render' AND state='running' AND lease_until_ms=heartbeat_ms+?" : "(state='queued' OR (state='running' AND lease_until_ms<=?))"} RETURNING ${jobFields}`,
        [now, now + lease, ownerId, id, completedRender ? renderPollMs : now],
      );
      return readJob(row);
    },
    async heartbeat(id: string, attempt: number) {
      const now = Date.now();
      const rows = await query(
        `UPDATE story_jobs SET heartbeat_ms=?,lease_until_ms=? WHERE ${currentJob}
 AND state='running' AND attempt=? AND lease_until_ms>? RETURNING id`,
        [now, now + leaseMs, ownerId, id, attemptNumber.parse(attempt), now],
      );
      return rows.length === 1;
    },
    async cancel(id: string) {
      const rows = await query(
        `UPDATE story_jobs SET state='cancelled',heartbeat_ms=NULL,lease_until_ms=NULL
 WHERE ${currentJob} AND state IN ('queued','running') RETURNING id`,
        [ownerId, id],
      );
      return rows.length === 1;
    },
    async finish(id: string, attempt: number, input: z.input<typeof outcome>) {
      const result = outcome.parse(input);
      const job = await getJob(id);
      if (!job || job.state !== "running" || job.attempt !== attempt)
        return false;
      const output = result.state === "succeeded" ? result.output : null;
      if (
        result.state === "succeeded" &&
        (job.phase === "render") !== Boolean(output)
      )
        return false;
      if (output) {
        const project = await get(job.projectId);
        if (
          !project ||
          output.durationMs !== project.durationMs ||
          output.width !==
            (project.settings.aspect === "portrait" ? 1080 : 1920)
        )
          return false;
      }
      const rows = await query(
        `UPDATE story_jobs SET state=?,error_code=?,render_json=?,heartbeat_ms=NULL,lease_until_ms=NULL
 WHERE ${currentJob} AND state='running' AND attempt=? AND lease_until_ms>? RETURNING id`,
        [
          result.state,
          result.state === "failed" ? result.error : null,
          output ? JSON.stringify(output) : null,
          ownerId,
          id,
          attempt,
          Date.now(),
        ],
      );
      return rows.length === 1;
    },
    async recordUsage(
      id: string,
      attempt: number,
      input: z.input<typeof video.usage>,
    ) {
      const event = video.usage.parse(input);
      const rows = await query(
        `INSERT INTO story_usage(job_id,event_id,usage_json)
 SELECT id,?,? FROM story_jobs WHERE ${currentJob} AND state='running' AND attempt=? AND lease_until_ms>?
 ON CONFLICT DO NOTHING RETURNING event_id`,
        [
          event.eventId,
          JSON.stringify(event),
          ownerId,
          id,
          attemptNumber.parse(attempt),
          Date.now(),
        ],
      );
      return rows.length === 1;
    },
  };
}
