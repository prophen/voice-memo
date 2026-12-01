import { z } from "zod";
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
export const MAX_DURATION_MS = 15 * 60 * 1000;
// Recording preference order. MP4/AAC first: every browser can play it back,
// including iPhone Safari, which fails on MediaRecorder WebM. Browsers that
// can't record MP4 (Firefox) fall back to WebM or Ogg.
export const audioTypes = [
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mpeg",
  "audio/wav",
] as const;
export const uploadInput = z.object({
  contentType: z.enum(audioTypes),
  size: z.number().int().positive().max(MAX_AUDIO_BYTES),
  durationMs: z.number().int().positive().max(MAX_DURATION_MS),
});
export function audioExtension(type: string) {
  return type === "audio/mpeg" ? "mp3" : type === "audio/wav" ? "wav" : type.startsWith("audio/mp4")
    ? "m4a"
    : type.startsWith("audio/ogg")
      ? "ogg"
      : "webm";
}
export const actionKind = z.enum(["todo", "x_post", "blog_outline"]);
export type ActionKind = z.infer<typeof actionKind>;
export const actionLabels: Record<ActionKind, string> = {
  todo: "To-do list",
  x_post: "X post draft",
  blog_outline: "Blog outline",
};
export function exactQuote(transcript: string, candidate: string): string {
  if (candidate.trim() && transcript.includes(candidate.trim()))
    return candidate.trim();
  // Normalize whitespace while retaining offsets into the original transcript.
  const normalized = transcript.replace(/\s+/g, " ");
  const wanted = candidate.trim().replace(/\s+/g, " ");
  const start = wanted ? normalized.indexOf(wanted) : -1;
  if (start >= 0) {
    const offsets: number[] = [];
    for (let i = 0; i < transcript.length; i++) {
      offsets.push(i);
      if (/\s/.test(transcript[i]!))
        while (i + 1 < transcript.length && /\s/.test(transcript[i + 1]!)) i++;
    }
    return transcript.slice(
      offsets[start],
      (offsets[start + wanted.length - 1] ?? 0) + 1,
    );
  }
  const sentences = transcript.match(/[^.!?]+[.!?]?/g) ?? [];
  return (
    sentences.find((s) => s.trim().split(/\s+/).length > 8) ??
    sentences[0] ??
    transcript
  ).trim();
}
export function durationLabel(ms: number | null) {
  const seconds = Math.floor((ms ?? 0) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
// Lines that only make sense after the sentence before them.
const leansBack = /^(which|that's why|that is why|this is why)\b/i;
/**
 * The memo's pull quote: an exact passage, never a throwaway fragment.
 * The model's pick is kept when it holds up; a tiny fragment ("That's it.")
 * falls back to the first substantial sentence, and a line that leans on the
 * sentence before it ("Which is exactly when you need it.") gets that sentence.
 */
export function pullQuote(transcript: string, candidate: string): string {
  const quote = exactQuote(transcript, candidate);
  if (quote.split(/\s+/).filter(Boolean).length < 4)
    return exactQuote(transcript, "");
  if (!leansBack.test(quote)) return quote;
  const at = transcript.indexOf(quote);
  const before = transcript.slice(0, at).trimEnd();
  if (at < 0 || !before) return quote;
  const end = Math.max(
    before.lastIndexOf(".", before.length - 2),
    before.lastIndexOf("!", before.length - 2),
    before.lastIndexOf("?", before.length - 2),
  );
  return transcript.slice(end + 1, at + quote.length).trim();
}
