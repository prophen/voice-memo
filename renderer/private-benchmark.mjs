// Explicit staging invocation only. A run directory records one ID per case so
// an interrupted client can resume polling without creating another render.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { dimensions } from "./fixture.mjs";
const [dir, option] = process.argv.slice(2);
assert.ok(dir && existsSync(dir) && option === "--run-staging");
const { MEDIA_SECRET, BENCHMARK_SECRET } = JSON.parse(
  readFileSync(
    execFileSync(
      "git",
      ["rev-parse", "--git-path", "thoughtjar-staging.json"],
      { encoding: "utf8" },
    ).trim(),
  ),
);
assert.ok(MEDIA_SECRET && MEDIA_SECRET !== BENCHMARK_SECRET);
const origin = "https://thoughtjar-render-staging.nikema.workers.dev";
function call(path, method = "GET", body, headers = {}) {
  return fetch(origin + path, {
    method,
    body,
    headers: { authorization: "Bearer " + MEDIA_SECRET, ...headers },
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
}
for (const [seconds, style, aspect] of [
  [15, "illustrated-memories", "portrait"],
  [60, "scrapbook", "landscape"],
  [180, "caption-story", "portrait"],
]) {
  const file = dir + "/" + seconds;
  if (existsSync(file + ".verified")) continue;
  const uuid = () => crypto.randomUUID();
  const meta = file + ".json";
  const entry = existsSync(meta)
    ? JSON.parse(readFileSync(meta))
    : {
        project: uuid(),
        id: uuid(),
        photo: uuid(),
        scene: uuid(),
        started: Date.now(),
      };
  const { project, id, photo, scene } = entry;
  if (!existsSync(meta))
    writeFileSync(meta, JSON.stringify(entry), { flag: "wx" });
  const root = "/private/" + project,
    path = root + "/render/" + id,
    video = root + "/video/" + id;
  assert.equal((await fetch(origin + path)).status, 404);
  let response = await call(path);
  if (response.status === 404) {
    const image = style === "caption-story" ? null : photo;
    if (image) {
      const bytes = await sharp({
        create: {
          width: 960,
          height: 1200,
          channels: 3,
          background: "#315546",
        },
      })
        .composite([
          {
            input: Buffer.from(
              '<svg width="960" height="1200"><circle cx="460" cy="380" r="210" fill="#efbe71"/><path d="M0 820L480 490L960 840V1200H0Z" fill="#c96845"/></svg>',
            ),
          },
        ])
        .jpeg()
        .toBuffer();
      const stored = await call(root + "/visual/" + image, "PUT", bytes, {
        "content-type": "image/jpeg",
      });
      assert.ok(
        stored.ok || stored.status === 409,
        "photo upload " +
          stored.status +
          (stored.ok ? "" : " " + (await stored.text()).slice(0, 40)),
      );
    }
    const audio = execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=" + seconds,
        "-c:a",
        "libopus",
        "-f",
        "ogg",
        "pipe:1",
      ],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    const track = {
      version: "1",
      skillVersion: "1",
      style,
      aspect,
      durationMs: seconds * 1000,
      scenes: [
        { id: scene, image, startMs: 0, endMs: seconds * 1000, x: 50, y: 50 },
      ],
      captions: Array.from({ length: seconds / 5 }, (_, i) => ({
        startMs: i * 5000,
        endMs: i * 5000 + 4000,
        text: "At the market · " + (i + 1),
      })),
    };
    const form = new FormData();
    form.set("audio", new Blob([audio], { type: "audio/ogg" }), "tone.ogg");
    form.set("revision", "1");
    form.set("timeline", JSON.stringify(track));
    response = await call(path, "POST", form);
  }
  assert.ok(response.ok, "submission " + response.status);
  let state = await response.json();
  console.log(seconds, id, state.state);
  while (["queued", "running"].includes(state.state)) {
    await delay(10000);
    const result = await call(path);
    if (!result.ok) throw Error("poll " + result.status);
    state = await result.json();
  }
  console.log(seconds, state);
  writeFileSync(file + ".result.json", JSON.stringify(state));
  assert.equal(state.state, "succeeded");
  assert.equal(state.projectId, project);
  assert.equal((await fetch(origin + video)).status, 404);
  const partial = await call(video, "GET", undefined, { range: "bytes=0-15" });
  assert.equal(partial.status, 206);
  assert.equal((await partial.arrayBuffer()).byteLength, 16);
  const mp4 = await call(video);
  assert.equal(mp4.status, 200);
  const bytes = Buffer.from(await mp4.arrayBuffer());
  assert.equal(bytes.length, state.metrics.bytes);
  writeFileSync(file + ".mp4", bytes);
  const { streams } = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      file + ".mp4",
    ]),
  );
  const v = streams.find((s) => s.codec_name === "h264"),
    a = streams.find((s) => s.codec_name === "aac");
  assert.deepEqual([v.width, v.height], dimensions(aspect));
  assert.equal(Number(v.nb_frames), seconds * 30);
  assert.ok(Math.abs(Number(v.duration) - Number(a.duration)) < 1 / 30);
  console.log("PASS", seconds, v.duration, a.duration);
  assert.equal((await call(root, "DELETE")).status, 204);
  assert.equal((await call(video)).status, 404);
  writeFileSync(file + ".verified", JSON.stringify([v.duration, a.duration]));
}
