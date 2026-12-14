import { renameSync } from "node:fs";
import { execFileSync } from "node:child_process";

// Recorders can stop the audio encoder just before the UI clock stops.
// Pad only the tail, within the same 250 ms tolerance as caption alignment.
// Never stretch speech, shift timestamps or trim a longer recording here.
export function prepareAudio(dir, durationMs) {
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
      "-map",
      "0:a:0",
      "-vn",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-t",
      "181",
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
