import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { sampleMemo } from "~/lib/sample-memo";

const { audioSrc, ...example } = sampleMemo;
const audio = "public" + audioSrc;

it("ships the landing example's timed transcript and outputs without a remote audio reference", () => {
  const fixture = readFileSync("ios/Thoughtjar/sample-memo.json", "utf8");
  expect(JSON.parse(fixture)).toEqual(example);
  expect(readFileSync("ios/project.yml", "utf8")).toContain(
    "- path: ../" + audio + "\n        buildPhase: resources",
  );
  expect(createHash("sha256").update(readFileSync(audio)).digest("hex")).toBe(
    "e249ae45c018167cfcb001c1582ba0fdb5402dab87f435992ddd543d4012c3d0",
  );
});

it.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)(
  "decodes non-silent local audio spanning the transcript without an output device",
  () => {
    const result = spawnSync("ffmpeg", [
      "-v",
      "error",
      "-xerror",
      "-i",
      audio,
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "s16le",
      "-",
    ]);
    expect(result.status).toBe(0);
    const seconds = result.stdout.length / (8000 * 2);
    expect(Math.abs(seconds - example.durationMs / 1000)).toBeLessThan(0.1);
    expect(result.stdout.some((byte) => byte !== 0)).toBe(true);
    for (const line of example.lines) expect(line.start).toBeLessThan(seconds);
  },
);
