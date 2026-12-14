import { fontNames, paletteNames } from "../../renderer/caption-style.mjs";
import { z } from "zod";
import { MAX_DURATION_MS } from "./memo";

export const maxDurationMs = 180_000;
export const minClipMs = 5_000;
export const maxAssets = 100;
export const duration = z
  .int()
  .positive()
  .max(maxDurationMs, "Recordings longer than three minutes are unsupported.");
/** A whole recording, which can be longer than one video. */
export const recordingDuration = z.int().positive().max(MAX_DURATION_MS);
/** The part of a longer recording one video uses, in original milliseconds. */
export const clip = z
  .strictObject({
    startMs: z.int().nonnegative().max(MAX_DURATION_MS),
    endMs: recordingDuration,
  })
  .refine(
    (c) =>
      c.endMs - c.startMs >= minClipMs && c.endMs - c.startMs <= maxDurationMs,
    "Choose a part from 5 seconds to 3 minutes long.",
  );
export type Clip = z.infer<typeof clip>;
const key = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/);
const version = z.literal(1);
const count = z.int().nonnegative();
function unique(values: string[]) {
  return new Set(values).size === values.length;
}

export const creativeDirection = z.enum(["cinematic", "literal", "poetic"]);
export type CreativeDirection = z.infer<typeof creativeDirection>;
export const settings = z.strictObject({
  version,
  style: z.enum(["illustrated-memories", "caption-story", "scrapbook"]),
  aspect: z.enum(["portrait", "landscape"]),
  creativeDirection: creativeDirection.optional(),
  illustrationStyle: z.literal("cartoon").optional(),
  clip: clip.optional(),
  skillVersion: key,
  templateVersion: key,
  plannerModel: key,
  imageModel: key.nullable(),
});
export const project = z.strictObject({
  version,
  id: z.uuid(),
  memoId: z.uuid(),
  sourceRevision: z.string().min(1),
  durationMs: duration,
  revision: count,
  settings,
});

const interval = { startMs: z.int().nonnegative(), endMs: duration };
export const caption = z.strictObject({
  ...interval,
  text: z.string().trim().min(1).max(500),
});
export const direction = z.strictObject({
  motion: z.enum(["hold", "push-in", "pull-back", "pan-left", "pan-right"]),
  transition: z.enum(["cut", "fade"]),
});
const scene = z.strictObject({
  direction: direction.optional(),
  crop: z
    .strictObject({ x: z.int().min(0).max(100), y: z.int().min(0).max(100) })
    .optional(),
  ...interval,
  id: z.uuid(),
  description: z.string().trim().min(1).max(2000),
  assetIds: z.array(z.uuid()).max(8).refine(unique),
  personIds: z.array(z.uuid()).max(10).refine(unique),
});
const person = z.strictObject({
  id: z.uuid(),
  label: z.string().trim().min(1).max(80),
  permissionConfirmed: z.literal(true),
  referenceIds: z.array(z.uuid()).min(1).max(5).refine(unique),
});
export const captionAppearance = z.strictObject({
  font: z.enum(fontNames),
  palette: z.enum(paletteNames),
});
export const storyboard = z
  .strictObject({
    version,
    durationMs: duration,
    appearance: captionAppearance.optional(),
    reviewCaptions: z.literal(true).optional(),
    scenes: z.array(scene).min(1).max(60),
    captions: z.array(caption).min(1).max(1500),
    people: z.array(person).max(10),
  })
  .superRefine((board, ctx) => {
    const invalid = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    for (const track of [board.scenes, board.captions]) {
      let previous = 0;
      for (const item of track) {
        if (
          item.startMs < previous ||
          item.endMs <= item.startMs ||
          item.endMs > board.durationMs ||
          (track === board.scenes && item.startMs !== previous)
        )
          return invalid("Invalid timeline");
        previous = item.endMs;
      }
      if (track === board.scenes && previous !== board.durationMs)
        invalid("Scenes must cover the entire recording");
    }
    const people = board.people.map((p) => p.id);
    if (!unique(people) || !unique(board.scenes.map((s) => s.id)))
      invalid("Duplicate person or scene");
    if (
      board.scenes.some((s) => s.personIds.some((id) => !people.includes(id)))
    )
      invalid("Unknown person");
    const references = board.people.flatMap((p) => p.referenceIds);
    const visuals = board.scenes.flatMap((s) => s.assetIds);
    if (!unique(references) || visuals.some((id) => references.includes(id)))
      invalid("Private reference cannot be reused");
    if (new Set([...references, ...visuals]).size > maxAssets)
      invalid("Too many assets");
  });
const image = {
  version,
  id: z.uuid(),
  mime: z.enum(["image/png", "image/jpeg", "image/webp"]),
  bytes: z
    .int()
    .positive()
    .max(20 * 1024 * 1024),
  width: z.int().positive().max(8192),
  height: z.int().positive().max(8192),
};
export const asset = z.discriminatedUnion("kind", [
  z.strictObject({
    ...image,
    kind: z.literal("reference"),
    personId: z.uuid(),
    permissionConfirmed: z.literal(true),
  }),
  z.strictObject({ ...image, kind: z.literal("photo") }),
  z.strictObject({
    ...image,
    kind: z.literal("illustration"),
    jobId: z.uuid().optional(),
    referenceIds: z.array(z.uuid()).max(5).optional(),
    model: key,
    promptVersion: key,
    sceneId: z.uuid(),
  }),
]);
export const render = z
  .strictObject({
    version,
    id: z.uuid(),
    mime: z.literal("video/mp4"),
    bytes: z
      .int()
      .positive()
      .max(1024 ** 3),
    durationMs: duration,
    fps: z.literal(30),
    width: z.literal([1080, 1920]),
    height: z.literal([1080, 1920]),
  })
  .refine((r) => r.width !== r.height);
export const jobRequest = z
  .strictObject({
    version,
    projectId: z.uuid(),
    revision: count,
    phase: z.enum(["align", "plan", "generate", "render"]),
    idempotencyKey: key,
  })
  .refine((r) => r.revision > 0 || r.phase === "align" || r.phase === "plan");
export const failure = z.enum([
  "invalid_source",
  "empty_clip",
  "caption_mismatch",
  "uncertain_timing",
  "refused",
  "unavailable",
  "timeout",
  "invalid_output",
  "budget_exceeded",
]);
export const job = jobRequest
  .safeExtend({
    id: z.uuid(),
    state: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    attempt: count,
    heartbeatMs: z.int().nullable(),
    leaseUntilMs: z.int().nullable(),
    error: failure.nullable(),
    output: render.nullable(),
  })
  .refine(
    (j) =>
      (j.state === "running"
        ? j.attempt > 0 &&
          j.heartbeatMs !== null &&
          j.leaseUntilMs !== null &&
          j.leaseUntilMs > j.heartbeatMs
        : j.heartbeatMs === null && j.leaseUntilMs === null) &&
      (j.state === "failed") === (j.error !== null) &&
      (j.phase === "render" && j.state === "succeeded") === (j.output !== null),
  );
export const usage = z.strictObject({
  version,
  eventId: z.uuid(),
  model: key.nullable(),
  inputTokens: count,
  outputTokens: count,
  images: count,
  elapsedMs: count,
  costMicros: count.nullable(),
});

type Cue = { startMs: number; endMs: number; text: string };
/**
 * Keep the captions spoken entirely inside a clip, timed from the clip start.
 * A caption crossing either edge is left out and the result asks for review,
 * because its words are only partly in the audio.
 */
export function clipCaptions<T extends { captions: Cue[]; durationMs: number }>(
  timing: T & { reviewCaptions?: true },
  part?: Clip,
) {
  if (!part) return timing;
  const inside = timing.captions.filter(
    (c) => c.startMs >= part.startMs && c.endMs <= part.endMs,
  );
  const cut = timing.captions.some(
    (c) =>
      c.startMs < part.endMs &&
      c.endMs > part.startMs &&
      (c.startMs < part.startMs || c.endMs > part.endMs),
  );
  if (!inside.length)
    throw Error("No speech is fully inside the chosen part of the recording.");
  return {
    ...timing,
    durationMs: part.endMs - part.startMs,
    captions: inside.map((c) => ({
      ...c,
      startMs: c.startMs - part.startMs,
      endMs: c.endMs - part.startMs,
    })),
    ...((timing.reviewCaptions || cut) && { reviewCaptions: true as const }),
  };
}
