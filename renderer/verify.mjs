import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dimensions } from "./fixture.mjs";

export function verify(file, aspect) {
  const { streams, format } = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      file,
    ]),
  );
  const v = streams.find((s) => s.codec_name === "h264"),
    a = streams.find((s) => s.codec_name === "aac");
  assert.deepEqual([v.width, v.height], dimensions(aspect));
  assert.equal(v.r_frame_rate, "30/1");
  assert.equal(Number(v.nb_frames), 1800);
  for (const stream of [a, v, format])
    assert.ok(Math.abs(Number(stream.duration) - 60) < 0.05);
  const decode = (args) =>
    execFileSync("ffmpeg", ["-v", "error", "-i", file, ...args, "pipe:1"], {
      maxBuffer: 2 * 1024 * 1024,
    });
  const pcm = decode(["-vn", "-ac", "1", "-ar", "8000", "-f", "s16le"]);
  // The disk radius goes from 307px to 265px once per second. Sample a
  // small patch 290px from center to locate every visible beat.
  const patch = decode([
    "-an",
    "-vf",
    "crop=8:8:iw/2+286:ih/2-4,scale=1:1,format=gray",
    "-f",
    "rawvideo",
  ]);
  assert.equal(patch.length, 1800);
  let maxOffsetMs = 0;
  for (let second = 0; second < 60; second++) {
    const frame = second * 30;
    const visible = patch[frame] > 100 ? frame : frame + 1;
    assert.ok(
      patch[visible] > 100 && patch[frame + 28] < 60,
      "Missing visual pulse at " + second,
    );
    if (second) assert.ok(patch[frame - 1] < 60);
    const begin = second * 8000;
    let onset = Math.max(0, begin - 500);
    while (onset < begin + 500 && Math.abs(pcm.readInt16LE(onset * 2)) < 500)
      onset++;
    maxOffsetMs = Math.max(
      maxOffsetMs,
      Math.abs(onset / 8 - (visible * 1000) / 30),
    );
    for (let i = begin + 1800; i < begin + 7400; i += 20)
      assert.ok(
        Math.abs(pcm.readInt16LE(i * 2)) < 500,
        "Unexpected sound between pulses",
      );
  }
  assert.ok(maxOffsetMs <= 1000 / 30 + 0.125, "Audio drift exceeds one frame");
  return {
    width: v.width,
    height: v.height,
    videoSeconds: v.duration,
    audioSeconds: a.duration,
    maxOffsetMs,
  };
}
