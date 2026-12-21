import { BufferSource, Input, MP3, MP4, OGG, WAVE, WEBM } from "mediabunny";
import { MAX_DURATION_MS } from "~/lib/memo";

// Read the stored audio track before reserving usage. Container-level
// duration and the upload form may both differ from the packet timeline.
export async function audioDuration(bytes: Uint8Array) {
  const input = new Input({
    source: new BufferSource(bytes),
    formats: [MP4, WEBM, OGG, WAVE, MP3],
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("Missing audio track");
    const seconds =
      (await track.computeDuration()) - (await track.getFirstTimestamp());
    const duration = Math.round(seconds * 1000);
    // Allow the browser’s 200 ms stop timer, scheduling jitter and codec padding.
    if (
      !Number.isSafeInteger(duration) ||
      duration <= 0 ||
      duration > MAX_DURATION_MS + 1000
    )
      throw new Error("Invalid audio duration");
    return Math.min(duration, MAX_DURATION_MS);
  } finally {
    input.dispose();
  }
}
