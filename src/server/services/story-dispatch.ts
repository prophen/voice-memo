import "server-only";
import { z } from "zod";
import type { job } from "~/lib/story-video";
import { projectTimeline } from "../../../renderer/template.mjs";
import { query } from "../db";
import { requireCloudAccess } from "./age-access";
import { runtimeEnv } from "../runtime";
import { mediaRequest } from "./story-media";
import { renderPollMs, storyVideos } from "./story-videos";
import { getMemo } from "./memos";
import { alignStory } from "./story-alignment";
import { clipCaptions } from "~/lib/story-video";
import { InvalidPlan, planStory } from "./story-agent";
import { generateScene, illustrateMissing } from "./story-images";
import { readAudio } from "./storage";

type Job = z.infer<typeof job>;
// Explicit opt-in for verified accounts or a general release.
function storyAudience() {
  if (runtimeEnv("STORY_VIDEOS_ENABLED") !== "1") return [];
  const value = runtimeEnv("STORY_VIDEO_OWNER_ID")?.trim();
  if (!value) return [];
  if (value === "*") return "*" as const;
  const owners = value.split(",").map((id) => id.trim());
  return owners.some((id) => !id || id.includes("*")) ? [] : owners;
}
export function storiesEnabled(ownerId: string) {
  const audience = storyAudience();
  return audience === "*" || audience.includes(ownerId);
}
export async function wake() {
  await mediaRequest("/private/wake", {
    method: "POST",
    signal: AbortSignal.timeout(3000),
  }).catch(() => undefined);
}
export async function stopRender(task: Job) {
  if (task.phase === "render")
    await mediaRequest("/private/" + task.projectId + "/render/" + task.id, {
      method: "DELETE",
    }).catch(() => undefined);
}
const remote = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  revision: z.int(),
  aspect: z.enum(["portrait", "landscape"]),
  durationMs: z.int(),
  state: z.enum(["queued", "running", "failed", "cancelled", "succeeded"]),
  progress: z.int().min(0).max(99).optional(),
  metrics: z
    .object({
      bytes: z.int().positive(),
      renderMs: z.int().nonnegative().optional(),
    })
    .optional(),
});
// Called only for an authenticated owner's active export. Progress is optional
// and a renderer outage must not hide the storyboard or cancellation controls.
export async function renderProgress(task: Job) {
  try {
    const res = await mediaRequest(
      "/private/" + task.projectId + "/render/" + task.id,
      { signal: AbortSignal.timeout(1800) },
    );
    if (!res.ok) return null;
    const data = remote.parse(await res.json());
    if (
      data.id !== task.id ||
      data.projectId !== task.projectId ||
      data.revision !== task.revision
    )
      return null;
    return data.state === "succeeded" ? 99 : (data.progress ?? null);
  } catch {
    return null;
  }
}
async function exportVideo(ownerId: string, task: Job) {
  const store = storyVideos(ownerId);
  const project = await store.get(task.projectId);
  const board = await store.load(task.projectId, task.revision);
  if (!project || !board || project.revision !== task.revision)
    throw Error("Stale export");
  const path = "/private/" + project.id + "/render/" + task.id;
  let status = await mediaRequest(path);
  if (status.status === 404) {
    const track = projectTimeline(project.settings, board);
    const assets = await store.assets(project.id);
    for (const scene of track.scenes) {
      if (
        scene.image &&
        !assets.some((a) => a.id === scene.image && a.kind !== "reference")
      )
        throw Error("Missing visual");
    }
    const memo = await getMemo(project.memoId, ownerId);
    if (memo.updated_at !== project.sourceRevision) throw Error("Stale source");
    const bytes = await readAudio(memo.audio_key, memo.audio_bytes);
    const form = new FormData();
    form.set("timeline", JSON.stringify(track));
    form.set("revision", String(task.revision));
    form.set(
      "audio",
      new Blob([new Uint8Array(bytes)], { type: memo.audio_content_type }),
      "original",
    );
    if ((await store.getJob(task.id))?.state !== "running") return;
    status = await mediaRequest(path, { method: "POST", body: form });
  }
  if (status.status === 409) return store.defer(task, 30000);
  if (!status.ok) throw Error("Renderer unavailable");
  const state = remote.parse(await status.json());
  if (
    state.id !== task.id ||
    state.projectId !== project.id ||
    state.revision !== task.revision ||
    state.durationMs !== project.durationMs ||
    state.aspect !== project.settings.aspect
  )
    throw Error("Invalid renderer response");
  if (state.state === "queued" || state.state === "running")
    return store.defer(task, renderPollMs);
  if (state.state !== "succeeded" || !state.metrics)
    throw Error("Render failed");
  if (state.metrics.renderMs !== undefined)
    await store.recordUsage(task.id, task.attempt, {
      version: 1,
      eventId: task.id,
      model: null,
      inputTokens: 0,
      outputTokens: 0,
      images: 0,
      costMicros: null,
      elapsedMs: state.metrics.renderMs,
    });
  const portrait = state.aspect === "portrait";
  await store.finish(task.id, task.attempt, {
    state: "succeeded",
    output: {
      version: 1,
      id: task.id,
      mime: "video/mp4",
      bytes: state.metrics.bytes,
      durationMs: state.durationMs,
      fps: 30,
      width: portrait ? 1080 : 1920,
      height: portrait ? 1920 : 1080,
    },
  });
}
async function reserveStep(
  ownerId: string,
  task: Job,
  phase: "align" | "plan",
) {
  const [reserved] = await query(
    `INSERT INTO story_paid_steps(job_id,phase)
 SELECT id,? FROM story_jobs WHERE owner_id=? AND id=? AND attempt=? AND state='running' AND lease_until_ms>?
 ON CONFLICT DO NOTHING RETURNING job_id`,
    [phase, ownerId, task.id, task.attempt, Date.now()],
  );
  if (!reserved) throw Error("Provider step already attempted");
}
async function perform(ownerId: string, task: Job) {
  const store = storyVideos(ownerId);
  const project = await store.get(task.projectId);
  if (!project || project.revision !== task.revision) return;
  if (task.phase === "render") return exportVideo(ownerId, task);
  if (task.phase === "generate" && task.idempotencyKey.startsWith("batch.")) {
    if (await illustrateMissing(ownerId, task)) await wake();
    return;
  }
  if (task.phase === "generate")
    return store.publish(task, await generateScene(ownerId, task));
  let alignmentStarted = 0;
  const aligned = await alignStory(
    ownerId,
    project.memoId,
    project.sourceRevision,
    async () => {
      await reserveStep(ownerId, task, "align");
      alignmentStarted = Date.now();
    },
  );
  if (alignmentStarted)
    await store.recordUsage(task.id, task.attempt, {
      version: 1,
      eventId: crypto.randomUUID(),
      model: aligned.model,
      inputTokens: 0,
      outputTokens: 0,
      images: 0,
      costMicros: null,
      elapsedMs: Date.now() - alignmentStarted,
    });
  if (task.phase === "align")
    return store.finish(task.id, task.attempt, { state: "succeeded" });
  // Timing covers the whole memo. Plan only the part this video uses.
  const part = project.settings.clip;
  const timing = clipCaptions(aligned, part);
  await reserveStep(ownerId, task, "plan");
  const memo = await getMemo(project.memoId, ownerId);
  const started = Date.now();
  const result = await planStory(
    ownerId,
    project.settings,
    { captions: timing.captions, durationMs: timing.durationMs, people: [] },
    // The memo summary describes the whole recording, not the chosen part.
    part ? "" : (memo.summary ?? ""),
  );
  await store.recordUsage(task.id, task.attempt, {
    version: 1,
    eventId: task.id,
    model: project.settings.plannerModel,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    images: 0,
    costMicros: null,
    elapsedMs: Date.now() - started,
  });
  if (timing.reviewCaptions) result.board.reviewCaptions = true;
  return store.publish(task, result.board);
}

export async function advanceStory(renderId?: string) {
  const audience = storyAudience();
  if (!audience.length) return;
  const owners = audience === "*" ? [] : audience;
  const filter = owners.length
    ? `AND owner_id IN (${owners.map(() => "?").join(",")})`
    : "";
  // Internal scheduler only. The job supplies owner identity for every subsequent operation.
  const [row] = await query<{ id: string; owner_id: string }>(
    renderId
      ? `SELECT id,owner_id FROM story_jobs WHERE id=? AND phase='render' AND state='running' ${filter}`
      : `SELECT id,owner_id FROM story_jobs WHERE (state='queued' OR (state='running' AND lease_until_ms<=?)) ${filter} ORDER BY created_at,rowid LIMIT 1`,
    [renderId ?? Date.now(), ...owners],
  );
  if (!row) return;
  const store = storyVideos(row.owner_id);
  const task = await store.claim(row.id, 240000, !!renderId);
  if (!task) return;
  try {
    if (task.attempt > (task.phase === "render" ? 24 : 3)) {
      await stopRender(task);
      return await store.finish(task.id, task.attempt, {
        state: "failed",
        error: "timeout",
      });
    }
    await requireCloudAccess(row.owner_id);
    await perform(row.owner_id, task);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code =
      error instanceof InvalidPlan
        ? "invalid_output"
        : /allowance|limit reached/.test(message)
          ? "budget_exceeded"
          : /refus|moderation/.test(message)
            ? "refused"
            : message.startsWith("No speech is fully inside")
              ? "empty_clip"
              : message.startsWith("The transcript differs")
                ? "caption_mismatch"
                : /^(Invalid caption timing|Uncertain speech timing)/.test(
                      message,
                    )
                  ? "uncertain_timing"
                  : /timing|transcript|recording/i.test(message)
                    ? "invalid_source"
                    : "unavailable";
    if (task.phase === "render" && task.attempt < 3 && code === "unavailable")
      await store.defer(task, 5000 * task.attempt);
    else
      await store.finish(task.id, task.attempt, {
        state: "failed",
        error: code,
      });
  }
}
