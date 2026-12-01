import "server-only";
import { getHarakumo } from "../harakumo";
import { resourceId } from "~/lib/config";
import { MAX_AUDIO_BYTES } from "~/lib/memo";
export function signPlayback(key: string) {
  return getHarakumo().storage.presign(resourceId("HARAKUMO_BUCKET_ID"), {
    key,
    method: "get",
    expiresIn: 3600,
  });
}
export async function readAudio(
  key: string,
  expectedBytes: number,
  maxBytes = MAX_AUDIO_BYTES,
) {
  const { url } = await signPlayback(key);
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.body)
    throw new Error("Audio is not available in storage.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes || size > expectedBytes)
        throw new Error("Audio exceeds its declared size.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (size !== expectedBytes || size === 0)
    throw new Error("Audio upload is incomplete.");
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
