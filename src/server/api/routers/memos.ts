import { applyWordCorrections, correctEditedText, wordCorrections } from "~/lib/word-corrections";
import { memoText, memoTextField, MAX_SPELLCHECK_TEXT } from "~/lib/memo-edit";
import { correctSpelling } from "~/server/services/spelling";
import { reserveModelOperation } from "~/server/services/model-usage";
import { conversationHistory } from "~/lib/conversation";
import {
  answerFromMemos,
  dailyDigest,
  jsonCompletion,
  library,
} from "~/server/services/assistant";
import { reminderTimeQuote } from "~/lib/reminder";
import { singleFlight } from "~/lib/single-flight";
import { logFailure } from "~/server/diagnostics";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  actionKind,
  audioExtension,
  MAX_AUDIO_BYTES,
  uploadInput,
  type ActionKind,
} from "~/lib/memo";
import { resourceId } from "~/lib/config";
import { query } from "~/server/db";
import { getHarakumo } from "~/server/harakumo";
import { transform } from "~/server/openai";
import {
  canRetry,
  getMemo,
  memoView,
  processMemo,
  type MemoRow,
} from "~/server/services/memos";

import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import { sharedMemo } from "~/server/services/shares";
const idInput = z.object({ id: z.string().uuid() });
// Enough for years of daily memos; only dates and status are returned.
const TIMELINE_LIMIT = 5000;
type Action = {
  id: string;
  kind: ActionKind;
  content: string;
  created_at: string;
};
async function cleanupAudio(
  id: string,
  ownerId: string,
  removed: { audio_key: string } | undefined,
  requireExisting: boolean,
) {
  const memo =
    removed ??
    (
      await query<{ audio_key: string | null }>(
        "SELECT audio_key FROM cancelled_user_uploads WHERE id = ? AND owner_id = ? AND NOT EXISTS (SELECT 1 FROM memos WHERE id = ?)",
        [id, ownerId, id],
      )
    )[0];
  if (!memo && requireExisting)
    throw new TRPCError({ code: "NOT_FOUND", message: "Memo not found." });
  if (memo?.audio_key) {
    try {
      await getHarakumo().storage.deleteObject(
        resourceId("HARAKUMO_BUCKET_ID"),
        memo.audio_key,
      );
      await query(
        "UPDATE cancelled_user_uploads SET audio_key = NULL WHERE id = ? AND owner_id = ?",
        [id, ownerId],
      );
    } catch (error) {
      logFailure("delete-storage-cleanup", error, id);
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message:
          "Recording cleanup failed. Retry the deletion.",
      });
    }
  }
}
const generateOnce = singleFlight<Action>();
export const memosRouter = createTRPCRouter({
  correctSpelling: protectedProcedure
    .input(idInput.extend({ text: memoText.refine((text) => text.length <= MAX_SPELLCHECK_TEXT, "Check spelling on text up to 20,000 characters.") }))
    .mutation(async ({ input, ctx }) => {
      const memo = await getMemo(input.id, ctx.user.id);
      if (memo.status !== "ready") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Wait for processing before editing." });
      await reserveModelOperation(ctx.user.id);
      try {
        return await correctSpelling(input.text);
      } catch (error) {
        logFailure("correct-spelling", error, input.id);
        throw new TRPCError({ code: "BAD_GATEWAY", message: "Could not check spelling. Your text is unchanged. Try again or edit it yourself." });
      }
    }),
  updateText: protectedProcedure
    .input(idInput.extend({ field: memoTextField, text: memoText, original: z.string().max(100_000), applyThroughout: z.boolean().default(true) }))
    .mutation(async ({ input, ctx }) => {
      const memo = await getMemo(input.id, ctx.user.id);
      if (memo.status !== "ready") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Wait for processing before editing." });
      const corrections = input.applyThroughout ? wordCorrections(input.original, input.text) : [];
      function bounded<T>(apply: () => T): T {
        try { return apply(); } catch (error) {
          if (error instanceof RangeError) throw new TRPCError({ code: "BAD_REQUEST", message: "These corrections would make a memo field too long. Turn off Apply throughout this memo or use a shorter replacement." });
          throw error;
        }
      }
      const correct = (text: string | null) => text === null ? null : bounded(() => applyWordCorrections(text, corrections));
      // Apply corrections to the original fields once, then preserve the user's
      // explicitly changed words. This handles a -> b, b -> c without cascading.
      const edited = bounded(() => correctEditedText(input.original, input.text, corrections));
      const transcript = input.field === "transcript" ? edited : correct(memo.transcript);
      const summary = input.field === "summary" ? edited : correct(memo.summary);
      const title = correct(memo.title);
      const quote = correct(memo.pull_quote);
      const tagsJson = corrections.length ? JSON.stringify([...new Set(z.array(z.string()).parse(JSON.parse(memo.tags_json)).map((tag) => bounded(() => applyWordCorrections(tag, corrections))))]) : memo.tags_json;
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(memo.updated_at) + 1)).toISOString();
      // Save all memo fields atomically. The revision check protects other fields
      // too if a concurrent correction arrives after this memo was read.
      const [saved] = await query<{ id: string }>(
        `UPDATE memos SET transcript = ?, summary = ?, title = ?, pull_quote = ?, tags_json = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'ready' AND ${input.field} = ? AND updated_at = ? RETURNING id`,
        [transcript, summary, title, quote, tagsJson, updatedAt, input.id, ctx.user.id, input.original, memo.updated_at],
      );
      if (!saved) throw new TRPCError({ code: "CONFLICT", message: "This memo changed since you started editing. Copy your edits, then cancel and reopen the editor to load the latest text." });
      return { ok: true };
    }),
  shared: publicProcedure
    .input(z.object({ token: z.string().uuid() }))
    .query(async ({ input }) => {
      const memo = await sharedMemo(input.token);
      if (!memo)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "This shared memo is unavailable.",
        });
      return memo;
    }),
  ask: protectedProcedure
    .input(
      z.object({
        question: z.string().trim().min(1).max(2000),
        history: conversationHistory,
        timezone: z.string().max(100),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const sources = await library(ctx.user.id);
      if (sources.length) await reserveModelOperation(ctx.user.id);
      return answerFromMemos(
        input.question,
        sources,
        `Current UTC time: ${new Date().toISOString()}. User timezone: ${input.timezone}. Interpret relative dates using that timezone.`,
        input.history,
      );
    }),
  digest: protectedProcedure
    .input(
      z
        .object({
          start: z.string().datetime(),
          end: z.string().datetime(),
          timezone: z.string().max(100),
        })
        .refine((v) => {
          const duration = Date.parse(v.end) - Date.parse(v.start);
          return duration >= 23 * 3600_000 && duration <= 25 * 3600_000;
        }, "Choose a single local day."),
    )
    .query(({ input, ctx }) =>
      dailyDigest(ctx.user.id, input.start, input.end, input.timezone),
    ),
  deleteDraft: protectedProcedure
    .input(idInput.extend({ draftId: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      await getMemo(input.id, ctx.user.id);
      await query("DELETE FROM memo_actions WHERE id = ? AND memo_id = ?", [
        input.draftId,
        input.id,
      ]);
      return { ok: true };
    }),
  reminder: protectedProcedure
    .input(idInput)
    .mutation(async ({ input, ctx }) => {
      const memo = await getMemo(input.id, ctx.user.id);
      if (memo.status !== "ready" || !memo.transcript)
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Wait for this memo to finish processing.",
        });
      await reserveModelOperation(ctx.user.id);
      const reminder = z
        .object({
          title: z.string().min(1).max(160),
          description: z.string().max(2000),
          suggestedTime: z.string().max(200).nullable(),
        })
        .parse(
          await jsonCompletion(
            'Extract one actionable reminder. Return JSON {"title":"short action", "description":"details grounded in the memo", "suggestedTime":null}. Replace null only with an exact quote of a date or time phrase from the transcript. Use JSON null, never the string "null", when absent. Do not invent deadlines. The user will choose the calendar date.',
            { transcript: memo.transcript, recordedAt: memo.created_at },
          ),
        );
      return {
        ...reminder,
        suggestedTime: reminderTimeQuote(
          memo.transcript,
          reminder.suggestedTime,
        ),
      };
    }),
  share: protectedProcedure
    .input(idInput.extend({ enabled: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      const memo = await getMemo(input.id, ctx.user.id);
      if (input.enabled && memo.status !== "ready")
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Wait for processing before sharing.",
        });
      const [row] = await query<{ share_token: string | null }>(
        "UPDATE memos SET share_token = CASE WHEN ? = 1 THEN COALESCE(share_token, ?) ELSE NULL END WHERE id = ? AND owner_id = ? RETURNING share_token",
        [input.enabled ? 1 : 0, crypto.randomUUID(), input.id, ctx.user.id],
      );
      if (!row)
        throw new TRPCError({ code: "NOT_FOUND", message: "Memo not found." });
      return { token: row.share_token };
    }),
  delete: protectedProcedure.input(idInput).mutation(async ({ input, ctx }) => {
    // The database trigger removes dependent rows and prevents upload resurrection.
    const [removed] = await query<{ audio_key: string }>(
      "DELETE FROM memos WHERE id = ? AND owner_id = ? RETURNING audio_key",
      [input.id, ctx.user.id],
    );
    await cleanupAudio(input.id, ctx.user.id, removed, true);
    return { ok: true };
  }),
  email: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        requestId: z.string().uuid(),
        to: z.string().trim().email().max(254),
        includeSummary: z.boolean(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const memo = await getMemo(input.id, ctx.user.id);
      if (!memo.transcript)
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Wait for the transcript before sending.",
        });
      // Reserve atomically: duplicate clicks never send twice, even across restarts.
      const reserved = await query<{ id: string }>(
        "INSERT OR IGNORE INTO memo_emails (id, owner_id, memo_id, created_at) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM memo_emails WHERE owner_id = ? AND created_at > ?) < 10 RETURNING id",
        [
          input.requestId,
          ctx.user.id,
          input.id,
          new Date().toISOString(),
          ctx.user.id,
          new Date(Date.now() - 3600_000).toISOString(),
        ],
      );
      if (!reserved.length)
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message:
            "This send was already requested, or you reached the ten-emails-per-hour limit. Check your inbox before sending again.",
        });
      try {
        const result = await getHarakumo().mail.send({
          projectId: resourceId("HARAKUMO_PROJECT_ID"),
          to: input.to,
          subject: `Voice memo: ${(memo.title ?? "Untitled memo").replace(/[\r\n]/g, " ").slice(0, 150)}`,
          text: [
            memo.title ?? "Voice memo",
            input.includeSummary && memo.summary
              ? `Summary\n${memo.summary}`
              : "",
            `Transcript\n${memo.transcript}`,
          ]
            .filter(Boolean)
            .join("\n\n"),
        });
        if (result.message.status !== "sent")
          throw new Error("Mail was not sent");
        await query(
          "UPDATE memo_emails SET status = 'sent' WHERE id = ? AND owner_id = ?",
          [input.requestId, ctx.user.id],
        );
      } catch {
        throw new TRPCError({
          code: "BAD_GATEWAY",
          message:
            "Delivery could not be confirmed. Check the recipient's inbox before starting a new send.",
        });
      }
      return { ok: true };
    }),
  presignUpload: protectedProcedure
    .input(uploadInput.extend({ memoId: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      const id = input.memoId;
      const key = `memos/${id}/audio.${audioExtension(input.contentType)}`;
      const now = new Date().toISOString();
      await query(
        "INSERT OR IGNORE INTO memos (id, created_at, updated_at, status, audio_key, audio_content_type, audio_bytes, duration_ms, owner_id) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM cancelled_user_uploads WHERE id = ? AND owner_id = ?)",
        [
          id,
          now,
          now,
          "uploading",
          key,
          input.contentType,
          input.size,
          input.durationMs,
          ctx.user.id,
          id,
          ctx.user.id,
        ],
      );
      const memo = await getMemo(id, ctx.user.id);
      if (
        memo.status !== "uploading" ||
        memo.audio_key !== key ||
        memo.audio_bytes !== input.size ||
        memo.audio_content_type !== input.contentType ||
        memo.duration_ms !== input.durationMs
      )
        throw new TRPCError({
          code: "CONFLICT",
          message: "This memo has already changed. Open it from your library.",
        });
      const signed = await getHarakumo().storage.presign(
        resourceId("HARAKUMO_BUCKET_ID"),
        {
          key,
          method: "put",
          contentType: input.contentType,
          size: input.size,
          maxBytes: MAX_AUDIO_BYTES,
          expiresIn: 900,
        },
      );
      return { memoId: id, url: signed.url, expiresAt: signed.expiresAt };
    }),
  discardUpload: protectedProcedure
    .input(idInput)
    .mutation(async ({ input, ctx }) => {
      // Retain a cancellation marker: an overlapping retry cannot recreate this
      // ID while its old object is being deleted. Marker writes are retry-safe.
      await query(
        "INSERT OR IGNORE INTO cancelled_user_uploads (id, owner_id, audio_key) VALUES (?, ?, (SELECT audio_key FROM memos WHERE id = ? AND owner_id = ? AND status IN ('uploading','error') AND transcript IS NULL))",
        [input.id, ctx.user.id, input.id, ctx.user.id],
      );
      // Deletion and processing compete atomically; never delete a claimed memo.
      const [removed] = await query<{ audio_key: string }>(
        "DELETE FROM memos WHERE id = ? AND owner_id = ? AND status IN ('uploading','error') AND transcript IS NULL RETURNING audio_key",
        [input.id, ctx.user.id],
      );
      await cleanupAudio(input.id, ctx.user.id, removed, false);
      return { ok: true };
    }),
  confirmUpload: protectedProcedure
    .input(z.object({ memoId: z.string().uuid() }))
    .mutation(({ input, ctx }) => processMemo(input.memoId, ctx.user.id)),
  list: protectedProcedure
    .input(
      z
        .object({
          offset: z.number().int().min(0).default(0),
          search: z.string().trim().max(200).optional(),
          // A week from the jar shelf; created_at is stored as ISO UTC.
          range: z
            .object({ from: z.string().datetime(), to: z.string().datetime() })
            .optional(),
        })
        .optional(),
    )
    .query(async ({ input, ctx }) => {
      const term = input?.search;
      const range = input?.range;
      const searchSql = term
        ? " AND (COALESCE(title, '') || ' ' || COALESCE(summary, '') || ' ' || tags_json || ' ' || COALESCE(transcript, '')) LIKE ? ESCAPE '\\'"
        : "";
      const rangeSql = range ? " AND created_at >= ? AND created_at < ?" : "";
      const rows = await query<MemoRow>(
        "SELECT id, created_at, updated_at, status, error, duration_ms, title, summary, tags_json, pull_quote, mood, energy FROM memos WHERE owner_id = ?" +
          searchSql +
          rangeSql +
          " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
        [
          ctx.user.id,
          ...(term ? [`%${term.replace(/[\\%_]/g, "\\$&")}%`] : []),
          ...(range
            ? [
                new Date(range.from).toISOString(),
                new Date(range.to).toISOString(),
              ]
            : []),
          51,
          input?.offset ?? 0,
        ],
      );
      return {
        memos: rows.slice(0, 50).map(memoView),
        hasMore: rows.length > 50,
      };
    }),
  // Every memo's date and whether it needs a retry, for the weekly jars.
  timeline: protectedProcedure.query(async ({ ctx }) => {
    const rows = await query<
      Pick<MemoRow, "id" | "created_at" | "updated_at" | "status">
    >(
      "SELECT id, created_at, updated_at, status FROM memos WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
      [ctx.user.id, TIMELINE_LIMIT],
    );
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      unfinished: canRetry(row),
    }));
  }),
  byId: protectedProcedure.input(idInput).query(async ({ input, ctx }) => {
    const memo = await getMemo(input.id, ctx.user.id);
    const actions = await query<Action>(
      "SELECT id, kind, content, created_at FROM memo_actions WHERE memo_id = ? ORDER BY created_at DESC",
      [input.id],
    );
    return {
      ...memoView(memo),
      transcript: memo.transcript,
      shareToken: memo.share_token ?? null,
      actions,
    };
  }),
  playbackUrl: protectedProcedure
    .input(idInput)
    .query(async ({ input, ctx }) => {
      await getMemo(input.id, ctx.user.id);
      return { url: `/api/audio/${input.id}?v=${Date.now()}` };
    }),
  turnInto: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        kind: actionKind,
        requestId: z.string().uuid(),
      }),
    )
    .mutation(({ input, ctx }) =>
      generateOnce(
        `${ctx.user.id}:${input.id}:${input.kind}:${input.requestId}`,
        async () => {
          const memo = await getMemo(input.id, ctx.user.id);
          const [existing] = await query<Action>(
            "SELECT id, kind, content, created_at FROM memo_actions WHERE id = ? AND memo_id = ? AND kind = ?",
            [input.requestId, input.id, input.kind],
          );
          if (existing) return existing;
          if (memo.status !== "ready" || !memo.transcript)
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: "Wait for this memo to finish processing.",
            });
          await reserveModelOperation(ctx.user.id);
          let content: string;
          try {
            content = await transform(memo.transcript, input.kind);
          } catch (error) {
            logFailure("turn-into", error, input.id);
            throw new TRPCError({
              code: "BAD_GATEWAY",
              message: "Could not generate a draft. Please try again.",
            });
          }
          const createdAt = new Date().toISOString();
          await query(
            "INSERT OR IGNORE INTO memo_actions (id, memo_id, kind, content, created_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM memos WHERE id = ? AND owner_id = ?)",
            [
              input.requestId,
              input.id,
              input.kind,
              content,
              createdAt,
              input.id,
              ctx.user.id,
            ],
          );
          const [saved] = await query<Action>(
            "SELECT id, kind, content, created_at FROM memo_actions WHERE id = ? AND memo_id = ? AND kind = ?",
            [input.requestId, input.id, input.kind],
          );
          if (!saved)
            throw new TRPCError({
              code: "CONFLICT",
              message: "Draft could not be saved. Please generate a new draft.",
            });
          return saved;
        },
      ),
    ),
});
