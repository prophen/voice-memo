import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { renameSync, rmSync, statSync } from "node:fs";

export const maxBytes = 64 * 1024 * 1024;

// Keep normal renders untouched. Reserve 10% for rate-control variance and
// muxing overhead, plus 256 kb/s for the original AAC track.
export function videoBudget(durationMs, limit = maxBytes) {
  const kbps = Math.floor((limit * 8 * 0.9) / durationMs - 256);
  if (!Number.isSafeInteger(kbps) || kbps <= 0)
    throw Error("Invalid video budget");
  return kbps;
}
export async function fitExport(file, durationMs, limit = maxBytes) {
  if (statSync(file).size <= limit) return;
  const kbps = videoBudget(durationMs, limit);
  const smaller = file + ".compact.mp4";
  try {
    await promisify(execFile)(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-i",
        file,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-b:v",
        kbps + "k",
        "-maxrate",
        kbps + "k",
        "-bufsize",
        2 * kbps + "k",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        smaller,
      ],
      { timeout: 120000 },
    );
    if (statSync(smaller).size > limit) throw Error("Unexpected output size");
    renameSync(smaller, file);
  } finally {
    rmSync(smaller, { force: true });
  }
}
