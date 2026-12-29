import { audioDuration } from "./audio-duration";
import { plansEnabled, reserveMeteredOperation } from "./plans";
import { reserveModelOperation } from "~/server/services/model-usage";
import "server-only";
import { logFailure } from "../diagnostics";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { query } from "../db";
import { requireCloudAccess } from "./age-access";
import { readAudio } from "./storage";
import { enrich, transcribe } from "../openai";
export type MemoRow = {
  id: string;
  created_at: string;
  updated_at: string;
  status: "uploading" | "processing" | "ready" | "error";
  error: string | null;
  audio_key: string;
  audio_content_type: string;
  audio_bytes: number;
  duration_ms: number;
  transcript: string | null;
  title: string | null;
  summary: string | null;
  tags_json: string;
  pull_quote: string | null;
  mood?: string | null;
  energy?: string | null;
  share_token?: string | null;
};
// Longer than the sum of bounded storage, database, and OpenAI timeouts.
export const PROCESSING_LEASE_MS = 10 * 60_000;
export function memoView(row: MemoRow) {
  const parsed = z.array(z.string()).safeParse(JSON.parse(row.tags_json));
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    error: row.error,
    durationMs: row.duration_ms,
    audioContentType: row.audio_content_type,
    title: row.title,
    summary: row.summary,
    tags: parsed.success ? parsed.data : [],
    pullQuote: row.pull_quote,
    mood: row.mood ?? null,
    energy: row.energy ?? null,
    canRetry: canRetry(row),
  };
}
/** Uploaded but never finished processing: the owner needs to retry it. */
export function canRetry(row: Pick<MemoRow, "status" | "updated_at">) {
  return (
    row.status === "error" ||
    row.status === "uploading" ||
    (row.status === "processing" &&
      Date.parse(row.updated_at) < Date.now() - PROCESSING_LEASE_MS)
  );
}
export async function getMemo(id: string, ownerId: string) {
  const [memo] = await query<MemoRow>(
    "SELECT * FROM memos WHERE id = ? AND owner_id = ?",
    [id, ownerId],
  );
  if (!memo)
    throw new TRPCError({ code: "NOT_FOUND", message: "Memo not found." });
  return memo;
}
export async function processMemo(id: string, ownerId: string) {
  await requireCloudAccess(ownerId);
  const now = new Date().toISOString();
  // Atomic compare-and-set prevents double billing from duplicate confirmations.
  // A stale lease can be reclaimed after an interrupted request or container sleep.
  const [memo] = await query<MemoRow>(
    `UPDATE memos SET status = 'processing', error = NULL, updated_at = ?
    WHERE id = ? AND owner_id = ? AND (status IN ('uploading','error') OR (status = 'processing' AND updated_at < ?)) RETURNING *`,
    [
      now,
      id,
      ownerId,
      new Date(Date.now() - PROCESSING_LEASE_MS).toISOString(),
    ],
  );
  if (!memo) return memoView(await getMemo(id, ownerId));
  let step = "read-audio";
  try {
    let transcript = memo.transcript;
    if (transcript) await reserveModelOperation(ownerId);
    if (!transcript) {
      const buffer = await readAudio(memo.audio_key, memo.audio_bytes);
      step = "transcribe";
      await requireCloudAccess(ownerId);
      const duration = plansEnabled()
        ? await audioDuration(buffer)
        : memo.duration_ms;
      const release = await reserveMeteredOperation(
        ownerId,
        "audio_ms",
        duration,
      );
      transcript = await transcribe(
        buffer,
        memo.audio_key.split("/").pop()!,
        memo.audio_content_type,
        duration,
      ).catch(async (error: unknown) => {
        await release?.();
        throw error;
      });
      await query(
        "UPDATE memos SET transcript = ? WHERE id = ? AND status = ? AND updated_at = ?",
        [transcript, id, "processing", now],
      );
    }
    step = "summarize";
    await requireCloudAccess(ownerId);
    const metadata = await enrich(transcript);
    await query(
      `UPDATE memos SET status = 'ready', title = ?, summary = ?, tags_json = ?, pull_quote = ?, mood = ?, energy = ?, error = NULL, updated_at = ? WHERE id = ? AND status = 'processing' AND updated_at = ?`,
      [
        metadata.title,
        metadata.summary,
        JSON.stringify(metadata.tags),
        metadata.pullQuote,
        metadata.mood ?? null,
        metadata.energy ?? null,
        new Date().toISOString(),
        id,
        now,
      ],
    );
  } catch (error) {
    logFailure(`process-${step}`, error, id);
    await query(
      "UPDATE memos SET status = 'error', error = ?, updated_at = ? WHERE id = ? AND status = 'processing' AND updated_at = ?",
      [processingErrorMessage(error), new Date().toISOString(), id, now],
    );
  }
  return memoView(await getMemo(id, ownerId));
}

export function processingErrorMessage(error: unknown) {
  if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS")
    return error.message;
  if (error instanceof Error && error.message === "No speech was transcribed.")
    return "No speech was detected. Play your recording to check it, then record again with the correct microphone selected.";
  return "Your recording is saved, but processing did not finish. Please retry shortly. You can still play or download the original audio.";
}
