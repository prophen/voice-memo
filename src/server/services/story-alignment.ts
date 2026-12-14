import "server-only";
import { z } from "zod";
import { audioExtension, audioTypes, MAX_AUDIO_BYTES } from "~/lib/memo";
import { singleFlight } from "~/lib/single-flight";
import { caption, recordingDuration } from "~/lib/story-video";

import { query } from "../db";
import { reserveModelOperation } from "./model-usage";
import { readAudio } from "./storage";
import { transcribeTiming } from "../openai";

const maxTimed = 6000;
// Timing covers the whole memo, which can run past one video's 3 minutes.
const timedCaption = z.strictObject({
  startMs: z.int().nonnegative(),
  endMs: recordingDuration,
  text: caption.shape.text,
});
export const alignment = z
  .strictObject({
    version: z.literal(1),
    model: z.literal("whisper-1"),
    durationMs: recordingDuration,
    reviewCaptions: z.literal(true).optional(),
    // A whole memo can be up to 15 minutes. A video still uses at most 1,500.
    captions: z.array(timedCaption).min(1).max(maxTimed),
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
  words: z
    .array(
      z.object({
        word: z.string().trim().min(1),
        start: z.number().nonnegative(),
        end: z.number().nonnegative(),
      }),
    )
    .min(1)
    .max(maxTimed),
  segments: z
    .array(
      z.object({
        start: z.number().nonnegative(),
        end: z.number().positive(),
        text: z.string().trim().min(1),
        avg_logprob: z.number(),
        compression_ratio: z.number().nonnegative(),
        no_speech_prob: z.number().min(0).max(1),
      }),
    )
    .min(1)
    .max(maxTimed),
});
const normalize = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/\p{P}/gu, "")
    .trim()
    .replace(/\s+/gu, " ");
// Compare short runs of characters so this also works without word spaces.
// Count repeated runs only as often as they occur in both transcripts.
function similarText(a: string, b: string) {
  if (Math.min(a.length, b.length) < 12) return false;
  const counts = new Map<string, number>();
  for (let i = 2; i < a.length; i++) {
    const key = a.slice(i - 2, i + 1);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 2; i < b.length; i++) {
    const key = b.slice(i - 2, i + 1);
    const left = counts.get(key) ?? 0;
    if (left) {
      shared++;
      counts.set(key, left - 1);
    }
  }
  return shared >= 0.8 * (Math.max(a.length, b.length) - 2);
}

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
  const { words, segments } = parsed.data;
  // The decoded audio can be slightly longer than the recorder clock.
  // Only trim an end covered by that measured difference. Never shift starts.
  const latestEndMs = Math.max(
    durationMs,
    Math.round(parsed.data.duration * 1000),
  );
  const lowConfidence = segments.some(
    (s) =>
      s.avg_logprob < -1 || s.compression_ratio > 2.4 || s.no_speech_prob > 0.6,
  );
  if (
    segments.some(
      (s, i) =>
        s.end <= s.start ||
        Math.round(s.start * 1000) >= durationMs ||
        Math.round(s.end * 1000) > latestEndMs ||
        s.start < (segments[i - 1]?.end ?? 0),
    )
  )
    throw new Error("Invalid caption timing. Retry alignment.");
  // Pair the provider's measured word boundaries with the original spelling
  // and punctuation. Never interpolate a timestamp for an unmatched token.
  const saved = transcript.normalize("NFC").trim().replace(/\s+/gu, " ");
  const mismatch = () =>
    new Error(
      "The transcript differs from the recording. Review it before exporting.",
    );
  const compact = (s: string) => normalize(s).replaceAll(" ", "");
  const timed = segments
    .map((s) => s.text)
    .join(" ")
    .normalize("NFC")
    .replace(/\s+/gu, " ");
  const a = compact(saved),
    b = compact(timed);
  const wordingChanged = a !== b;
  if (lowConfidence && wordingChanged)
    throw new Error("Uncertain speech timing. Retry alignment.");
  let reviewCaptions =
    lowConfidence ||
    wordingChanged ||
    segments.some((s) => Math.round(s.end * 1000) > durationMs);
  if (!a || (wordingChanged && !similarText(a, b))) throw mismatch();
  // Use the timing pass's own wording when it differs. Each word must still
  // match the measured track exactly. The saved memo is never overwritten.
  const original = wordingChanged ? timed : saved;
  const captions: z.infer<typeof timedCaption>[] = [];
  let cursor = 0;
  let pending = "";
  for (const [index, word] of words.entries()) {
    const startMs = Math.round(word.start * 1000);
    const measuredEndMs = Math.round(word.end * 1000);
    if (measuredEndMs > latestEndMs || startMs >= durationMs)
      throw new Error("Invalid caption timing. Retry alignment.");
    const endMs = Math.min(measuredEndMs, durationMs);
    if (endMs !== measuredEndMs) reviewCaptions = true;
    const begin = cursor;
    const token = compact(word.word);
    if (!token) throw mismatch();
    let matched = "";
    while (cursor < original.length && matched.length < token.length) {
      const char = String.fromCodePoint(original.codePointAt(cursor)!);
      cursor += char.length;
      matched += compact(char);
    }
    if (matched !== token) throw mismatch();
    while (cursor < original.length && /\p{P}/u.test(original[cursor]!))
      cursor++;
    const text = pending + original.slice(begin, cursor);
    pending = "";
    const last = captions.at(-1);
    // Whisper sometimes places a whole word at the preceding word's end.
    // Keep that text in the same cue without inventing any extra duration.
    if (
      word.start === word.end &&
      last?.endMs === startMs &&
      !/[.!?。！？]$/u.test(last.text) &&
      last.text.length + text.length <= 64
    ) {
      last.text += text;
      continue;
    }
    // At a speech onset Whisper can instead pin the first word to the
    // following word's start. Carry its text forward only on an exact
    // boundary. A chain must terminate in a measured, positive interval.
    if (
      word.start === word.end &&
      words[index + 1]?.start === word.end &&
      text.trim().length <= 64
    ) {
      pending = text;
      continue;
    }
    if (startMs >= endMs || startMs < (last?.endMs ?? 0))
      throw new Error("Invalid caption timing. Retry alignment.");
    if (
      !last ||
      startMs - last.endMs >= 350 ||
      endMs - last.startMs > 4000 ||
      last.text.length + 1 + text.length > 64 ||
      /[.!?。！？]$/u.test(last.text)
    ) {
      captions.push({ startMs, endMs, text: text.trim() });
    } else {
      last.text += text;
      last.endMs = endMs;
    }
  }
  const result = alignment.safeParse({
    version: 1,
    model: "whisper-1",
    durationMs,
    ...(reviewCaptions && { reviewCaptions: true }),
    captions,
  });
  if (!result.success)
    throw new Error("Invalid caption timing. Retry alignment.");
  if (cursor !== original.length) throw mismatch();
  return result.data;
}
const once = singleFlight<z.infer<typeof alignment>>();
const source = z.object({
  audio_key: z.string().min(1),
  audio_bytes: z.int().positive().max(MAX_AUDIO_BYTES),
  audio_content_type: z.enum(audioTypes),
  transcript: z.string().min(1),
  duration_ms: recordingDuration,
  alignment_json: z.string().nullable(),
});
export async function alignStory(
  ownerId: string,
  memoId: string,
  revision: string,
  beforeTranscribe?: () => Promise<void>,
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
    await beforeTranscribe?.();
    await reserveModelOperation(ownerId);
    const type = memo.audio_content_type;
    const raw = await transcribeTiming(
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
