import { maxDurationMs } from "./story-video";

// The stop event includes encoder startup and callback delays. Measure short
// captures before writing WebM metadata so the player and story share a clock.
export async function recordingDuration(blob: Blob, elapsedMs: number) {
  // Bound decoding memory to recordings near the story length limit.
  if (!blob.size || elapsedMs > maxDurationMs + 1000) return elapsedMs;
  try {
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
    const measuredMs = Math.round(audio.duration * 1000);
    // Keep the original clock on incomplete decodes or implausible results.
    if (measuredMs > 0 && Math.abs(measuredMs - elapsedMs) <= 1000)
      return measuredMs;
  } catch {
    // Some browsers can record WebM without supporting Web Audio decoding.
  }
  return elapsedMs;
}
