import { unlimitedImages } from "~/server/services/model-usage";
import { listAvatars } from "~/server/services/story-avatars";
import {
  shareVideo,
  revokeVideo,
  videoLinks,
} from "~/server/services/story-shares";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, protectedProcedure } from "../trpc";
import {
  creativeDirection,
  captionAppearance,
  settings,
  storyboard,
} from "~/lib/story-video";
import { selectedReferences } from "~/lib/story-people";
import { storyVideos } from "~/server/services/story-videos";
import {
  renderProgress,
  storiesEnabled,
  wake,
  stopRender,
} from "~/server/services/story-dispatch";
import {
  recoverableTiming,
  saveCaptionDraft,
} from "~/server/services/story-draft";
import {
  storySettings,
  suggestDescriptions,
} from "~/server/services/story-agent";
import { projectTimeline } from "../../../../renderer/template.mjs";

function conflict(
  message = "This video changed. Refresh and try again.",
): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
const enabled = protectedProcedure.use(({ ctx, next }) => {
  if (!storiesEnabled(ctx.user.id)) throw new TRPCError({ code: "NOT_FOUND" });
  return next();
});
const target = z.object({
  projectId: z.uuid(),
  revision: z.int().nonnegative(),
});
const scene = storyboard.shape.scenes.element;
const change = z.discriminatedUnion("type", [
  z.object({ type: z.literal("assignMissing"), personId: z.uuid() }),
  z.object({
    type: z.literal("descriptions"),
    scenes: z
      .array(
        z.strictObject({ id: z.uuid(), description: scene.shape.description }),
      )
      .min(1)
      .max(12),
  }),
  z.object({
    type: z.literal("scene"),
    id: z.uuid(),
    description: scene.shape.description,
    personIds: scene.shape.personIds,
    crop: scene.shape.crop,
  }),
  z.object({
    type: z.literal("remove"),
    personId: z.uuid(),
    referenceId: z.uuid(),
  }),
  z.object({ type: z.literal("appearance"), appearance: captionAppearance }),
  z.object({ type: z.literal("swap"), id: z.uuid(), other: z.uuid() }),
]);
export const storiesRouter = createTRPCRouter({
  share: enabled
    .input(
      z.object({
        job: z.uuid(),
        days: z.literal([1, 7, 30]).nullable(),
        confirmed: z.literal(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!(await shareVideo(ctx.user.id, input.job, input.days))) conflict();
    }),
  revoke: protectedProcedure
    .input(z.uuid())
    .mutation(async ({ ctx, input }) => {
      if (!(await revokeVideo(ctx.user.id, input))) conflict();
    }),
  state: protectedProcedure
    .input(z.object({ memoId: z.uuid(), projectId: z.uuid().optional() }))
    .query(async ({ ctx, input }) => {
      const store = storyVideos(ctx.user.id);
      const ids = await store.list(input.memoId);
      if (!storiesEnabled(ctx.user.id) && !ids.length) return null;
      const id =
        input.projectId && ids.includes(input.projectId)
          ? input.projectId
          : ids[0];
      const video = id ? await store.get(id) : null;
      const jobs = video ? await store.jobs(video.id) : [];
      const rendering = jobs.find(
        (j) => j.phase === "render" && j.state === "running",
      );
      return {
        enabled: storiesEnabled(ctx.user.id),
        unlimitedImages: unlimitedImages(ctx.user.id),
        avatars: storiesEnabled(ctx.user.id)
          ? await listAvatars(ctx.user.id)
          : [],
        progress: rendering ? await renderProgress(rendering) : null,
        canDraft: !!(
          video &&
          video.revision === 0 &&
          jobs[0]?.state === "failed" &&
          storiesEnabled(ctx.user.id) &&
          (await recoverableTiming(ctx.user.id, video.id))
        ),
        ids,
        video,
        jobs,
        links: video ? await videoLinks(ctx.user.id, video.id) : [],
        board: video?.revision
          ? await store.load(video.id, video.revision)
          : null,
      };
    }),
  draft: enabled
    .input(z.object({ projectId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      if (!(await saveCaptionDraft(ctx.user.id, input.projectId))) conflict();
    }),
  improve: enabled
    .input(target.extend({ mode: creativeDirection }))
    .mutation(async ({ ctx, input }) => {
      const store = storyVideos(ctx.user.id);
      const video = await store.get(input.projectId);
      if (
        !video ||
        video.revision !== input.revision ||
        video.settings.style !== "illustrated-memories"
      )
        conflict();
      const board = await store.load(video.id, input.revision);
      if (
        !board ||
        (await store.jobs(video.id)).some(
          (j) => j.state === "queued" || j.state === "running",
        )
      )
        conflict();
      try {
        return await suggestDescriptions(
          ctx.user.id,
          video.settings,
          board,
          input.mode,
        );
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        conflict(
          "Could not suggest descriptions. Your storyboard is unchanged.",
        );
      }
    }),
  create: enabled
    .input(
      settings
        .pick({
          style: true,
          aspect: true,
          creativeDirection: true,
          illustrationStyle: true,
          clip: true,
        })
        .extend({ memoId: z.uuid(), requestId: z.uuid() }),
    )
    .mutation(async ({ ctx, input }) => {
      const store = storyVideos(ctx.user.id);
      const video = await store.create(
        input.memoId,
        storySettings(
          input.style,
          input.aspect,
          input.creativeDirection,
          input.illustrationStyle,
          input.clip,
        ),
        input.requestId,
      );
      if (!video)
        conflict(
          input.clip
            ? "Choose a part inside this recording, up to three minutes long."
            : "Choose a ready recording up to three minutes long, or a part of a longer one.",
        );
      if (!video.revision) {
        const task = await store.enqueue(
          {
            version: 1,
            projectId: video.id,
            revision: 0,
            phase: "plan",
            idempotencyKey: input.requestId,
          },
          true,
        );
        if (task) await wake();
      }
      return video.id;
    }),
  start: enabled
    .input(
      target.extend({
        phase: z.enum(["generate", "plan", "render"]),
        missingOnly: z.literal(true).optional(),
        reviewedCaptions: z.literal(true).optional(),
        sceneId: z.uuid().optional(),
        requestId: z.uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const store = storyVideos(ctx.user.id),
        video = await store.get(input.projectId);
      if (!video || video.revision !== input.revision) conflict();
      const { phase, requestId, sceneId } = input;
      let batchSize = 0;
      if (input.missingOnly && (phase !== "generate" || sceneId)) conflict();
      if (phase === "plan" && video.revision !== 0) conflict();
      if (phase !== "plan") {
        const board = await store.load(video.id, video.revision);
        if (!board) conflict();
        if (input.missingOnly) {
          const missing = board.scenes.filter((s) => !s.assetIds.length);
          if (
            video.settings.style !== "illustrated-memories" ||
            !missing.length ||
            missing.length > 12 ||
            missing.some((s) => selectedReferences(board, s.id).length > 5)
          )
            conflict("Choose up to five reference photos per missing scene.");
          batchSize = missing.length;
        } else if (
          phase === "generate" &&
          (!sceneId ||
            video.settings.style !== "illustrated-memories" ||
            !board.scenes.some((s) => s.id === sceneId) ||
            selectedReferences(board, sceneId).length > 5)
        )
          conflict("Choose a scene with up to five reference photos.");
        if (phase === "render") {
          if (board.reviewCaptions && !input.reviewedCaptions)
            conflict("Review the timed captions before exporting.");
          try {
            projectTimeline(video.settings, board);
          } catch {
            conflict("Complete every scene before exporting.");
          }
        }
      }
      const task = await store.enqueue(
        {
          version: 1,
          projectId: video.id,
          revision: video.revision,
          phase,
          idempotencyKey: batchSize
            ? "batch." + batchSize + "." + requestId
            : phase === "generate"
              ? sceneId + "." + requestId
              : requestId,
        },
        true,
      );
      if (!task)
        conflict(
          phase === "generate" && unlimitedImages(ctx.user.id)
            ? "Check for another active job and refresh the video before retrying."
            : "Another job is active or your daily limit has been reached.",
        );
      await wake();
      return task.id;
    }),
  edit: enabled
    .input(target.extend({ change }))
    .mutation(async ({ ctx, input }) => {
      const store = storyVideos(ctx.user.id),
        video = await store.get(input.projectId);
      if (!video || video.revision !== input.revision) conflict();
      const board = await store.load(video.id, video.revision);
      if (!board) conflict();
      const edit = input.change;
      if (edit.type === "assignMissing") {
        if (
          video.settings.style !== "illustrated-memories" ||
          !board.people.some(
            (p) => p.id === edit.personId && p.permissionConfirmed,
          )
        )
          conflict();
        const missing = board.scenes.filter(
          (s) => !s.assetIds.length && !s.personIds.includes(edit.personId),
        );
        if (!missing.length) conflict();
        for (const s of missing) {
          s.personIds.push(edit.personId);
          if (selectedReferences(board, s.id).length > 5)
            conflict("Choose up to five reference images per scene.");
        }
      } else if (edit.type === "descriptions") {
        if (
          video.settings.style !== "illustrated-memories" ||
          new Set(edit.scenes.map((s) => s.id)).size !== edit.scenes.length
        )
          conflict();
        for (const update of edit.scenes) {
          const scene = board.scenes.find((s) => s.id === update.id);
          if (!scene) conflict();
          scene.description = update.description;
        }
      } else if (edit.type === "appearance") {
        if (video.settings.style !== "caption-story") conflict();
        board.appearance = edit.appearance;
      } else if (edit.type === "remove") {
        const person = board.people.find((p) => p.id === edit.personId);
        if (!person?.referenceIds.includes(edit.referenceId)) conflict();
        person.referenceIds = person.referenceIds.filter(
          (id) => id !== edit.referenceId,
        );
        if (!person.referenceIds.length) {
          board.people = board.people.filter((p) => p.id !== person.id);
          for (const s of board.scenes)
            s.personIds = s.personIds.filter((id) => id !== person.id);
        }
      } else {
        const s = board.scenes.find((s) => s.id === edit.id);
        if (!s) conflict();
        if (edit.type === "swap") {
          const other = board.scenes.find((s) => s.id === edit.other);
          if (!other || video.settings.style !== "scrapbook") conflict();
          [s.assetIds, other.assetIds] = [other.assetIds, s.assetIds];
        } else {
          s.description = edit.description;
          s.personIds = edit.personIds;
          s.crop = edit.crop;
          if (selectedReferences(board, s.id).length > 5)
            conflict("Choose up to five reference photos per scene.");
        }
      }
      if (
        !(await store.save(video.id, video.revision, board, {
          keepIllustrations: edit.type === "descriptions",
        }))
      )
        conflict();
    }),
  cancel: protectedProcedure
    .input(z.uuid())
    .mutation(async ({ ctx, input }) => {
      const store = storyVideos(ctx.user.id),
        task = await store.getJob(input);
      if (!task || !(await store.cancel(input))) conflict();
      await stopRender(task);
    }),
  remove: protectedProcedure
    .input(z.uuid())
    .mutation(async ({ ctx, input }) => {
      if (!(await storyVideos(ctx.user.id).remove(input))) conflict();
      await wake();
    }),
});
