// Pip's voices. Both work for live calls and for spoken answers (TTS), so
// each has a recorded "Hi, I'm Pip" preview in public/thoughtjar/voices.
export const liveVoices = ["marin", "cedar"] as const;
export type LiveVoice = (typeof liveVoices)[number];
export type LiveCaption = {
  role: "user" | "assistant";
  text: string;
  start: number;
  end: number;
};
export function appendCaption(
  captions: LiveCaption[],
  role: LiveCaption["role"],
  delta: string,
  start: number,
  end: number,
) {
  const previous = captions.at(-1);
  if (previous?.role === role && start - previous.end < 1800) {
    return [
      ...captions.slice(0, -1),
      { ...previous, text: (previous.text + delta).slice(-6000), end },
    ].slice(-20);
  }
  return [...captions, { role, text: delta, start, end }].slice(-20);
}
// Each append is capped below the Live 500-token limit even for multibyte text.
export function commentaryChunks(text: string) {
  const chunks: string[] = [];
  let chunk = "";
  const encoder = new TextEncoder();
  for (const sentence of text.match(/[^.!?]+[.!?]*\s*/g) ?? [text]) {
    if (encoder.encode(chunk + sentence).length <= 450) {
      chunk += sentence;
      continue;
    }
    if (chunk) {
      chunks.push(chunk);
      chunk = "";
    }
    for (const char of sentence) {
      if (encoder.encode(chunk + char).length > 450) {
        chunks.push(chunk);
        chunk = "";
      }
      chunk += char;
    }
  }
  if (chunk.trim()) chunks.push(chunk);
  return chunks;
}
