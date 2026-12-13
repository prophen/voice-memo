import "server-only";
import { z } from "zod";
import { audioExtension, audioTypes, MAX_AUDIO_BYTES } from "~/lib/memo";
import { singleFlight } from "~/lib/single-flight";
import { caption, duration } from "~/lib/story-video";
import { query } from "../db";
import { reserveModelOperation } from "./model-usage";
import { readAudio } from "./storage";
import { transcribeSegments } from "../openai";

const alignment = z
  .strictObject({
    version: z.literal(1),
    model: z.literal("whisper-1"),
    durationMs: duration,
    captions: z.array(caption).min(1).max(1500),
  })
  .refine(({ captions, durationMs }) =>
    captions.every(
      (item, i) =>
        item.startMs >= (captions[i - 1]?.endMs ?? 0) &&
        item.endMs > item.startMs &&
        item.endMs <= durationMs,
    ),
  );
const provider = z.object({
  duration: z.number().positive(),
  segments: z
    .array(
      z.object({
        start: z.number().nonnegative(),
        end: z.number().positive(),
        text: z.string().trim().min(1),
        avg_logprob: z.number().min(-1),
        compression_ratio: z.number().max(2.4),
        no_speech_prob: z.number().min(0).max(0.6),
      }),
    )
    .min(1)
    .max(1500),
});
const normalize = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/\p{P}/gu, "")
    .trim()
    .replace(/\s+/gu, " ");
export function checkedAlignment(
  raw: unknown,
  transcript: string,
  durationMs: number,
) {
  const parsed = provider.safeParse(raw);
  if (
    !parsed.success ||
    Math.abs(parsed.data.duration * 1000 - durationMs) > 250
  )
    throw new Error(
      "Uncertain speech timing. Review the recording and retry alignment.",
    );
  const captions = parsed.data.segments.map((s) => ({
    startMs: Math.round(s.start * 1000),
    endMs: Math.round(s.end * 1000),
    text: s.text,
  }));
  const result = alignment.safeParse({
    version: 1,
    model: "whisper-1",
    durationMs,
    captions,
  });
  if (!result.success)
    throw new Error("Invalid caption timing. Retry alignment.");
  if (
    !normalize(transcript) ||
    normalize(captions.map((c) => c.text).join(" ")) !== normalize(transcript)
  )
    throw new Error(
      "The transcript differs from the recording. Review it before exporting.",
    );
  return result.data;
}
const once = singleFlight<z.infer<typeof alignment>>();
const source = z.object({
  audio_key: z.string().min(1),
  audio_bytes: z.int().positive().max(MAX_AUDIO_BYTES),
  audio_content_type: z.enum(audioTypes),
  transcript: z.string().min(1),
  duration_ms: duration,
  alignment_json: z.string().nullable(),
});
export async function alignStory(
  ownerId: string,
  memoId: string,
  revision: string,
) {
  return once(JSON.stringify([ownerId, memoId, revision]), async () => {
    const [row] = await query<unknown>(
      `SELECT m.audio_key,m.audio_bytes,m.audio_content_type,m.transcript,m.duration_ms,a.alignment_json
 FROM memos m LEFT JOIN story_alignments a ON a.memo_id=m.id AND a.owner_id=m.owner_id AND a.source_revision=m.updated_at
 WHERE m.owner_id=? AND m.id=? AND m.updated_at=? AND m.status='ready'`,
      [ownerId, memoId, revision],
    );
    if (!row) throw new Error("Recording unavailable or changed.");
    const memo = source.parse(row);
    if (memo.alignment_json)
      return alignment.parse(JSON.parse(memo.alignment_json));
    const audio = await readAudio(memo.audio_key, memo.audio_bytes);
    await reserveModelOperation(ownerId);
    const type = memo.audio_content_type;
    const raw = await transcribeSegments(
      audio,
      "recording." + audioExtension(type),
      type,
    );
    const result = checkedAlignment(raw, memo.transcript, memo.duration_ms);
    const [stored] = await query<{ alignment_json: string }>(
      `INSERT INTO story_alignments(memo_id,owner_id,source_revision,alignment_json)
 SELECT id,owner_id,updated_at,? FROM memos WHERE owner_id=? AND id=? AND updated_at=? AND status='ready'
 AND audio_key=? AND audio_bytes=? AND audio_content_type=? AND duration_ms=? AND transcript=?
 ON CONFLICT(memo_id,owner_id) DO UPDATE SET alignment_json=story_alignments.alignment_json RETURNING alignment_json`,
      [
        JSON.stringify(result),
        ownerId,
        memoId,
        revision,
        memo.audio_key,
        memo.audio_bytes,
        type,
        memo.duration_ms,
        memo.transcript,
      ],
    );
    if (!stored) throw new Error("Recording unavailable or changed.");
    return alignment.parse(JSON.parse(stored.alignment_json));
  });
}
