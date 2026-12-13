import { copyFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createRenderJob, executeRenderJob } from "@hyperframes/producer";
import { template } from "./template.mjs";
import { dimensions } from "./fixture.mjs";
const cases = process.argv.includes("--benchmark")
  ? [
      ["illustrated-memories", "portrait", 15],
      ["scrapbook", "landscape", 60],
      ["caption-story", "portrait", 180],
    ]
  : ["illustrated-memories", "caption-story", "scrapbook"].flatMap((style) =>
      ["portrait", "landscape"].map((aspect) => [style, aspect, 2]),
    );
for (const [style, aspect, seconds] of cases) {
  const start = Date.now();
  const dir = await mkdtemp("/tmp/story-");
  const image = style === "caption-story" ? null : crypto.randomUUID();
  const output = "/tmp/" + style + "-" + aspect + ".mp4";
  const story = {
    version: "2",
    skillVersion: "2",
    ...(style === "caption-story" && {
      appearance: { font: "Serif", palette: "Paper" },
    }),
    style,
    aspect,
    durationMs: seconds * 1000,
    scenes: [0, 1].map((i) => ({
      id: crypto.randomUUID(),
      startMs: i * seconds * 500,
      endMs: (i + 1) * seconds * 500,
      direction: { motion: i ? "pan-left" : "push-in", transition: "cut" },
      x: 50,
      y: 50,
      image,
    })),
    captions: [
      { startMs: 0, endMs: 910, text: "The Saturday market" },
      {
        startMs: 1100,
        endMs: seconds * 1000,
        text: "One table, a few loaves of sourdough, maybe the cardamom buns.",
      },
    ],
  };
  try {
    if (image)
      await sharp({
        create: {
          width: 1000,
          height: 800,
          channels: 3,
          background: "#3a685c",
        },
      })
        .jpeg()
        .toFile(dir + "/" + image + ".jpg");
    await copyFile("node_modules/gsap/dist/gsap.min.js", dir + "/gsap.min.js");
    await writeFile(dir + "/index.html", template(story));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=330:duration=" + seconds,
      dir + "/original.wav",
    ]);
    await executeRenderJob(
      createRenderJob({
        fps: 30,
        quality: "standard",
        format: "mp4",
        workers: 1,
      }),
      dir,
      output,
    );
    const { streams } = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-of",
        "json",
        output,
      ]),
    );
    const v = streams.find((s) => s.codec_name === "h264");
    assert.deepEqual([v.width, v.height], dimensions(aspect));
    assert.equal(Number(v.nb_frames), seconds * 30);
    if (style === "illustrated-memories") {
      // Our solid green fixture should darken even at the bottom left,
      // beyond the caption text box, in both aspect ratios.
      const pixels = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-ss",
        "0.5",
        "-i",
        output,
        "-frames:v",
        "1",
        "-vf",
        "scale=64:64",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
      ]);
      const green = (y) => pixels[3 * (y * 64 + 2) + 1];
      assert.ok(
        green(4) > 85 && green(61) < 65,
        "Full-frame caption gradient missing",
      );
    }
    assert.ok(streams.some((s) => s.codec_name === "aac"));
    const audio = streams.find((s) => s.codec_name === "aac");
    assert.ok(Math.abs(Number(audio.duration) - Number(v.duration)) < 1 / 30);
    console.log(
      "PASS",
      style,
      aspect,
      seconds,
      Date.now() - start,
      Number(v.duration),
      Number(audio.duration),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
