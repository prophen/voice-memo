import { renameSync } from "node:fs";
import { execFileSync } from "node:child_process";

// Recorders can stop the audio encoder just before the UI clock stops.
// Pad only the tail, within the same 250 ms tolerance as caption alignment.
// Never stretch speech or shift timestamps. A video made from part of a
// longer recording starts at that part: decode from the original start and
// discard samples before it, so the cut is sample-accurate in every format.
export function prepareAudio(dir, durationMs, startMs = 0) {
  const wav = dir + "/decoded.wav";
  const output = dir + "/original.wav";
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "mov,matroska,webm,ogg,wav,mp3",
      "-i",
      dir + "/source",
      ...(startMs ? ["-ss", (startMs / 1000).toFixed(3)] : []),
      "-map",
      "0:a:0",
      "-vn",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-t",
      // A whole recording is at most 3 minutes; a part ends at its own length.
      startMs ? (durationMs / 1000).toFixed(3) : "181",
      wav,
    ],
    { timeout: 30000 },
  );
  const samples = Number(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=duration_ts",
      "-of",
      "csv=p=0",
      wav,
    ]),
  );
  const target = durationMs * 48;
  if (
    !Number.isSafeInteger(samples) ||
    samples <= 0 ||
    target - samples > 250 * 48 ||
    samples - target > 50 * 48
  )
    throw Error("Duration mismatch");
  if (samples >= target) return renameSync(wav, output);
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", wav, "-af", "apad=whole_len=" + target, output],
    { timeout: 30000 },
  );
}
