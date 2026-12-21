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
    const factor =
      (await input.getFormat()) === WAVE ? wavSamplesPerBlock(bytes) : 1;
    const duration = Math.round(seconds * factor * 1000);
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

// Mediabunny 1.41 reports WAV time in blocks / sample rate. PCM has one
// sample per block. IMA and Microsoft ADPCM pack multiple samples per block.
function wavSamplesPerBlock(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = view.getUint32(0) !== 0x52494658; // RIFX is big-endian.
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = view.getUint32(offset + 4, little);
    const start = offset + 8;
    if (view.getUint32(offset) === 0x666d7420) {
      // fmt
      if (size < 16 || start + size > bytes.length) break;
      const format = view.getUint16(start, little);
      if (format !== 0x11 && format !== 0x02) return 1;
      const channels = view.getUint16(start + 2, little);
      const blockBytes = view.getUint16(start + 12, little);
      const bits = view.getUint16(start + 14, little);
      const headerBytes = format === 0x11 ? 4 : 7;
      const initialSamples = format === 0x11 ? 1 : 2;
      const samples =
        initialSamples + ((blockBytes / channels - headerBytes) * 8) / bits;
      if (!Number.isSafeInteger(samples) || samples < initialSamples) break;
      return samples;
    }
    offset = start + size + (size % 2);
  }
  throw new Error("Invalid WAV block size");
}
