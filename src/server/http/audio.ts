import { z } from "zod";
import { routeUser } from "../route-auth";
import { getMemo } from "../services/memos";
import { signPlayback } from "../services/storage";
import { audioRange } from "~/lib/audio-range";
import { MAX_AUDIO_BYTES } from "~/lib/memo";
import { logFailure } from "../diagnostics";

// Keeps only one chunk in memory, even when a storage provider ignores Range.
function boundedSlice(
  body: ReadableStream<Uint8Array>,
  start: number,
  end: number,
) {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (offset <= end) {
          const { done, value } = await reader.read();
          if (done) {
            controller.error(new Error("Incomplete audio."));
            return;
          }
          const chunkStart = offset;
          offset += value.length;
          const from = Math.max(0, start - chunkStart);
          const to = Math.min(value.length, end + 1 - chunkStart);
          if (to > from) controller.enqueue(value.subarray(from, to));
          if (offset > end) {
            controller.close();
            await reader.cancel();
            return;
          }
          if (to > from) return;
        }
      } catch {
        controller.error(new Error("Audio stream interrupted."));
        await reader.cancel().catch(() => undefined);
      }
    },
    cancel: () => reader.cancel(),
  });
}
export async function serveAudio(request: Request, id: string) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const user = await routeUser(request);
    if (!user)
      return new Response("Please sign in again.", { status: 401, headers });
    if (!z.string().uuid().safeParse(id).success)
      return new Response("Not found", { status: 404, headers });
    const memo = await getMemo(id, user.id);
    if (!(memo.audio_bytes > 0 && memo.audio_bytes <= MAX_AUDIO_BYTES))
      throw new Error("Invalid audio size");
    const range = audioRange(request.headers.get("range"), memo.audio_bytes);
    if (range === false)
      return new Response(null, {
        status: 416,
        headers: { ...headers, "Content-Range": `bytes */${memo.audio_bytes}` },
      });
    const { url } = await signPlayback(memo.audio_key);
    const upstream = await fetch(url, {
      headers: range ? { Range: `bytes=${range.start}-${range.end}` } : {},
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
      cache: "no-store",
    });
    if (!upstream.ok || !upstream.body) throw new Error("Audio unavailable");
    if (
      upstream.status === 206 &&
      (!range ||
        upstream.headers.get("content-range") !==
          `bytes ${range.start}-${range.end}/${memo.audio_bytes}`)
    ) {
      await upstream.body.cancel();
      throw new Error("Invalid storage range");
    }
    const size = range ? range.end - range.start + 1 : memo.audio_bytes;
    const start = range && upstream.status !== 206 ? range.start : 0;
    return new Response(boundedSlice(upstream.body, start, start + size - 1), {
      status: range ? 206 : 200,
      headers: {
        ...headers,
        "Content-Type": memo.audio_content_type,
        "Accept-Ranges": "bytes",
        "Content-Length": String(size),
        ...(range
          ? {
              "Content-Range": `bytes ${range.start}-${range.end}/${memo.audio_bytes}`,
            }
          : {}),
      },
    });
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "NOT_FOUND"
    )
      return new Response("Not found", { status: 404, headers });
    logFailure("audio-playback", error);
    return new Response("Audio could not be loaded. Please retry.", {
      status: 502,
      headers,
    });
  }
}
