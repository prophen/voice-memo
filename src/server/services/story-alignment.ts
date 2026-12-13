import "server-only";
import { z } from "zod";
import { audioExtension, audioTypes, MAX_AUDIO_BYTES } from "~/lib/memo";
import { singleFlight } from "~/lib/single-flight";
import { caption, duration } from "~/lib/story-video";
import { query } from "../db";
import { reserveModelOperation } from "./model-usage";
import { readAudio } from "./storage";
import { transcribeTiming } from "../openai";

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
  words: z
    .array(
      z.object({
        word: z.string().trim().min(1),
        start: z.number().nonnegative(),
        end: z.number().positive(),
      }),
    )
    .min(1)
    .max(1500),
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
  const { words, segments } = parsed.data;
  if (
    segments.some(
      (s, i) =>
        s.end <= s.start ||
        s.end * 1000 > durationMs + 0.5 ||
        s.start < (segments[i - 1]?.end ?? 0),
    )
  )
    throw new Error("Invalid caption timing. Retry alignment.");
  // Pair the provider's measured word boundaries with the original spelling
  // and punctuation. Never interpolate a timestamp for an unmatched token.
  const original = transcript.normalize("NFC").trim().replace(/\s+/gu, " ");
  const mismatch = () =>
    new Error(
      "The transcript differs from the recording. Review it before exporting.",
    );
  const compact = (s: string) => normalize(s).replaceAll(" ", "");
  if (
    !compact(original) ||
    compact(segments.map((s) => s.text).join("")) !== compact(original)
  )
    throw mismatch();
  const captions: z.infer<typeof caption>[] = [];
  let cursor = 0;
  for (const word of words) {
    const startMs = Math.round(word.start * 1000),
      endMs = Math.round(word.end * 1000);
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
    const text = original.slice(begin, cursor);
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
  duration_ms: duration,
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
