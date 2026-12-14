import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { manifest, composition } from "./fixture.mjs";
mock.module("@cloudflare/containers", {
  namedExports: { Container: class {} },
});
const { Renderer, default: worker } = await import("./worker.mjs");
const input = {
  id: crypto.randomUUID(),
  fixture: "pulse-60-v1",
  aspect: "portrait",
  fps: 30,
  durationMs: 60000,
  version: 1,
};
function runner() {
  const state = new Map();
  const r = new Renderer();
  r.ctx = {
    blockConcurrencyWhile: (fn) => fn(),
    storage: {
      get: (key) => state.get(key),
      put: (key, value) =>
        typeof key === "string"
          ? state.set(key, value)
          : Object.entries(key).forEach(([k, v]) => state.set(k, v)),
      delete: (key) => state.delete(key),
    },
  };
  r.schedule = mock.fn();
  r.destroy = async () => {};
  r.containerFetch = async () => Response.json({ ...input, state: "running" });
  return r;
}
test("only fixed fixture data is accepted", () => {
  for (const change of [
    { url: "https://example.org" },
    { aspect: "square" },
    { durationMs: 60001 },
    { html: "<script>" },
    { id: "../" },
  ]) {
    assert.equal(manifest.safeParse({ ...input, ...change }).success, false);
  }
  assert.match(
    composition("landscape"),
    /data-width="1920" data-height="1080"/,
  );
});
test("unauthenticated requests never reach the container", async () => {
  assert.equal(
    (await worker.fetch(new Request("https://example.org/jobs"), {}, {}))
      .status,
    404,
  );
});
test("duplicates are idempotent and a conflicting job is refused", async () => {
  const r = runner();
  assert.equal((await r.submit(input)).status, 202);
  assert.equal((await r.submit(input)).status, 200);
  assert.equal(
    (await r.submit({ ...input, id: crypto.randomUUID() })).status,
    409,
  );
  assert.equal((await r.submit({ ...input, aspect: "landscape" })).status, 409);
  assert.equal(r.schedule.mock.callCount(), 1);
});
test("a restarted container cannot publish a lost job", async () => {
  const r = runner();
  await r.submit(input);
  await r.tick(input.id);
  r.containerFetch = async () => Response.json(null);
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).error, "restart");
  assert.equal(
    (await r.submit({ ...input, id: crypto.randomUUID() })).status,
    202,
  );
});
test("expired work releases capacity", async () => {
  const r = runner();
  await r.submit(input);
  (await r.status(input.id)).started -= 610000;
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).state, "failed");
  assert.equal(await r.ctx.storage.get("active"), undefined);
});
test("transfers a chunked render to private storage only after checking its size", async () => {
  const r = runner();
  await r.submit(input);
  const put = mock.fn();
  r.env = { OUTPUT: { put } };
  let size = 4;
  r.containerFetch = async (url) =>
    url.endsWith("output")
      ? new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "video/mp4" },
        })
      : Response.json({
          ...input,
          state: "succeeded",
          metrics: { bytes: size },
        });
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).lastErrorStage, "transfer");
  assert.equal(put.mock.callCount(), 0);
  size = 3;
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).state, "succeeded");
  assert.deepEqual(put.mock.calls[0].arguments[1], new Uint8Array([1, 2, 3]));
});
test("normalizes EXIF rotation, strips metadata and rejects mislabeled, invalid or oversized uploads", async () => {
  const { default: sharp } = await import("sharp");
  const { normalize, maxUpload } = await import("./normalize.mjs");
  const source = await sharp({
    create: { width: 120, height: 60, channels: 3, background: "#cd9012" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const { data } = await normalize(source, "image/jpeg");
  const meta = await sharp(data).metadata();
  assert.deepEqual(
    [meta.width, meta.height, meta.orientation, meta.exif],
    [60, 120, undefined, undefined],
  );
  for (const [bytes, type] of [
    [source, "image/png"],
    [Buffer.from("invalid"), "image/jpeg"],
    [Buffer.alloc(maxUpload + 1), "image/jpeg"],
  ])
    await assert.rejects(normalize(bytes, type));
});
test("all six layouts share pinned timing and omit reference originals, labels and markup", async () => {
  const { projectTimeline, template } = await import("./template.mjs");
  const privateId = crypto.randomUUID(),
    image = crypto.randomUUID();
  for (const style of ["illustrated-memories", "caption-story", "scrapbook"])
    for (const aspect of ["portrait", "landscape"]) {
      const config = { style, aspect, templateVersion: "1", skillVersion: "1" };
      const board = {
        durationMs: 1000,
        people: [{ label: "Private", referenceIds: [privateId] }],
        scenes: [
          {
            id: crypto.randomUUID(),
            startMs: 0,
            endMs: 1000,
            assetIds: style === "caption-story" ? [] : [image],
            personIds: [privateId],
          },
        ],
        captions: [
          { text: "</span><script>bad()</script>", startMs: 20, endMs: 990 },
        ],
      };
      const track = projectTimeline(config, board);
      const html = template(track);
      assert.match(html, /paused:true/);
      assert.match(html, /original.wav/);
      for (const output of [
        html,
        template(track, { [image]: "data:image/jpeg;base64,AQID" }),
      ]) {
        assert.ok(
          !output.includes(privateId) &&
            !output.includes("Private") &&
            !output.includes("<script>bad"),
        );
        assert.doesNotMatch(output, /class="mark"|01 \/ 01/);
        if (aspect === "landscape" && style !== "caption-story") {
          assert.match(output, /object-fit:contain/);
          assert.doesNotMatch(output, /object-fit:cover/);
          assert.match(output, /"scale":0\.96/);
        }
        assert.ok(output.includes('data-start="0.02" data-duration="0.97"'));
      }
      assert.throws(() => template({ ...track, version: "2" }));
      if (style !== "caption-story") assert.throws(() => template(track, {}));
    }
});
test("private submission isolates projects and removes staged audio on cancellation", async () => {
  const { dispatch, prepareStory } = await import("./dispatch.mjs");
  const { projectTimeline } = await import("./template.mjs");
  const track = projectTimeline(
    {
      style: "caption-story",
      aspect: "portrait",
      templateVersion: "1",
      skillVersion: "1",
    },
    {
      durationMs: 1000,
      scenes: [
        { id: crypto.randomUUID(), assetIds: [], startMs: 0, endMs: 1000 },
      ],
      captions: [{ text: "Hello", startMs: 0, endMs: 900 }],
    },
  );
  const data = new FormData();
  data.set("audio", new Blob(["original"]));
  data.set("revision", "2");
  data.set("timeline", JSON.stringify(track));
  const r = runner(),
    p = crypto.randomUUID(),
    files = new Map();
  const env = {
    OUTPUT: {
      put: (k, v) => files.set(k, new Response(v)),
      get: (k) => files.get(k),
      delete: async (keys) => [keys].flat().forEach((k) => files.delete(k)),
    },
  };
  r.env = env;
  const send = (method, project = p) =>
    dispatch(
      new Request("https://example.org/", {
        method,
        headers: { "content-length": "1200" },
        body: method === "POST" ? data : undefined,
      }),
      env,
      r,
      project,
      input.id,
    );
  assert.equal((await send("POST")).status, 202);
  assert.equal((await send("GET", crypto.randomUUID())).status, 404);
  assert.equal((await send("POST")).status, 200);
  const form = await prepareStory(env.OUTPUT, await r.status(input.id));
  assert.equal(await form.get("audio").text(), "original");
  await send("DELETE");
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).state, "cancelled");
  assert.equal(files.size, 0);
});
test("upload distinguishes container unavailability from invalid photos without forwarding private errors", async () => {
  const { privateMedia } = await import("./private.mjs");
  for (const status of [400, 500, 503]) {
    const request = new Request(
      "https://example.org/private/" +
        crypto.randomUUID() +
        "/visual/" +
        crypto.randomUUID(),
      {
        method: "PUT",
        body: "jpeg",
        headers: { "content-type": "image/jpeg", "content-length": "4" },
      },
    );
    const reply = await privateMedia(
      request,
      {},
      {
        normalizePhoto: () =>
          new Response("sensitive provider error", { status }),
      },
    );
    assert.equal(reply.status, status === 400 ? 400 : 503);
    assert.doesNotMatch(await reply.text(), /sensitive/);
  }
});
test("version 2 illustrated moves fill landscape frames and fades never change the audio clock", async () => {
  const { camera, projectTimeline, template } = await import("./template.mjs");
  const settings = {
    templateVersion: "2",
    skillVersion: "2",
    aspect: "landscape",
    style: "illustrated-memories",
  };
  const scenes = ["push-in", "pull-back", "pan-left", "pan-right", "hold"].map(
    (motion, i) => ({
      id: crypto.randomUUID(),
      assetIds: [crypto.randomUUID()],
      startMs: i * 2000,
      endMs: (i + 1) * 2000,
      direction: { motion, transition: i ? "fade" : "cut" },
    }),
  );
  const board = {
    scenes,
    durationMs: 10000,
    captions: [{ startMs: 20, endMs: 900, text: "First" }],
  };
  const track = projectTimeline(settings, board);
  const moves = track.scenes.map((s, i) =>
    camera(s, track.scenes[i + 1], true),
  );
  for (const move of moves)
    for (const edge of [move.from, move.to])
      assert.ok(edge.scale - Math.abs(edge.xPercent) / 50 >= 1);
  assert.equal(moves[0].fadeOut, moves[1].fadeIn);
  assert.equal(moves[0].fadeIn, 0);
  assert.equal(moves[4].fadeOut, 0);
  assert.equal(moves[2].from.xPercent, -moves[3].from.xPercent);
  assert.deepEqual(moves[4].from, moves[4].to);
  const images = Object.fromEntries(
    track.scenes.map((s) => [s.image, "data:image/jpeg;base64,AQID"]),
  );
  for (const html of [template(track), template(track, images)]) {
    assert.ok(html.includes(JSON.stringify(moves)));
    assert.match(html, /object-fit:cover/);
    assert.doesNotMatch(html, /inset:74% 10% 8%/);
    assert.match(html, /illustrated-memories figure\{inset:0\}/);
  }
  assert.equal(template(track), template(JSON.parse(JSON.stringify(track))));
  assert.throws(() => template({ ...track, version: "1" }));
  assert.throws(() =>
    projectTimeline(settings, {
      ...board,
      scenes: scenes.map((s) => ({ ...s, direction: undefined })),
    }),
  );
});

test("Caption Story palettes and fonts agree in preview and export", async () => {
  const { projectTimeline, template } = await import("./template.mjs");
  const { fonts, palettes } = await import("./caption-style.mjs");
  const settings = {
    style: "caption-story",
    aspect: "portrait",
    templateVersion: "2",
    skillVersion: "2",
  };
  const board = {
    durationMs: 1000,
    scenes: [
      {
        id: crypto.randomUUID(),
        startMs: 0,
        endMs: 1000,
        assetIds: [],
        direction: { motion: "hold", transition: "cut" },
      },
    ],
    captions: [{ startMs: 0, endMs: 1000, text: "A caption" }],
  };
  const track = projectTimeline(settings, board);
  assert.equal(
    template(track),
    template({ ...track, appearance: { font: "Sans", palette: "Midnight" } }),
  );
  for (const [font, family] of Object.entries(fonts))
    for (const [palette, colors] of Object.entries(palettes)) {
      const styled = projectTimeline(settings, {
        ...board,
        appearance: { font, palette },
      });
      for (const html of [template(styled), template(styled, {})]) {
        for (const value of [
          family,
          colors.text,
          colors.glow,
          colors.base,
          colors.accent,
        ])
          assert.ok(html.includes(value));
      }
    }
  assert.throws(() =>
    template({ ...track, appearance: { font: "Sans", palette: "</style>" } }),
  );
  assert.throws(() =>
    template({
      ...track,
      style: "scrapbook",
      scenes: track.scenes.map((s) => ({ ...s, image: crypto.randomUUID() })),
      appearance: { font: "Sans", palette: "Ocean" },
    }),
  );
});

test("production starts the named isolated renderer and retains native method receivers", () => {
  const container = {
    images: { story: "pinned-image" },
    start: mock.fn(),
    monitor() {
      return this;
    },
  };
  const r = new Renderer({ container }, { SCHEDULING: "durable-object" });
  r.container.start({ enableInternet: true });
  assert.deepEqual(container.start.mock.calls[0].arguments, [
    { image: "pinned-image", instance: "standard-3", enableInternet: false },
  ]);
  assert.equal(r.container.monitor(), container);
});

test("short recorder tails get only silence, with no time shift or stretching", async (t) => {
  const { prepareAudio } = await import("./audio.mjs");
  const { mkdtempSync, rmSync, unlinkSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(tmpdir() + "/story-audio-");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const ff = (args) => execFileSync("ffmpeg", ["-v", "error", ...args]);
  ff([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1:sample_rate=48000",
    "-ac",
    "2",
    "-f",
    "wav",
    dir + "/source",
  ]);
  const pcm = (name) => ff(["-i", dir + "/" + name, "-f", "s16le", "pipe:1"]);
  const input = pcm("source");
  for (const ms of [1076, 1250]) {
    prepareAudio(dir, ms);
    const output = pcm("original.wav");
    assert.equal(output.length, ms * 48 * 4);
    assert.deepEqual(output.subarray(0, input.length), input);
    assert.ok(output.subarray(input.length).every((v) => v === 0));
    unlinkSync(dir + "/original.wav");
    unlinkSync(dir + "/decoded.wav");
  }
  for (const ms of [1251, 949]) {
    assert.throws(() => prepareAudio(dir, ms), /Duration mismatch/);
    unlinkSync(dir + "/decoded.wav");
  }
});

test("a part of a longer recording starts exactly at its chosen sample", async (t) => {
  const { prepareAudio } = await import("./audio.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(tmpdir() + "/story-clip-");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const ff = (args) => execFileSync("ffmpeg", ["-v", "error", ...args]);
  // A rising ramp makes every sample position identifiable.
  ff([
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=t/4:s=48000:d=4",
    "-ac",
    "2",
    "-f",
    "wav",
    dir + "/source",
  ]);
  const pcm = (name) => ff(["-i", dir + "/" + name, "-f", "s16le", "pipe:1"]);
  const input = pcm("source");
  prepareAudio(dir, 1500, 2000);
  const output = pcm("original.wav");
  const frame = 4; // two 16-bit channels
  assert.equal(output.length, 1500 * 48 * frame);
  assert.deepEqual(
    output,
    input.subarray(2000 * 48 * frame, 3500 * 48 * frame),
  );
  rmSync(dir + "/original.wav");
  // The part must still match the timeline length.
  assert.throws(() => prepareAudio(dir, 2500, 2000), /Duration mismatch/);
});

test("large exports fit the upload limit without re-encoding audio", async (t) => {
  const { fitExport } = await import("./size.mjs");
  const { mkdtempSync, rmSync, statSync, readFileSync } =
    await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(tmpdir() + "/story-size-");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = dir + "/test.mp4";
  const ff = (args) => execFileSync("ffmpeg", ["-v", "error", ...args]);
  ff([
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=30:duration=2",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=2",
    "-c:v",
    "libx264",
    "-crf",
    "8",
    "-c:a",
    "aac",
    file,
  ]);
  const audio = () => ff(["-i", file, "-c:a", "copy", "-f", "adts", "pipe:1"]);
  const track = audio();
  const original = readFileSync(file);
  await fitExport(file, 2000);
  assert.deepEqual(readFileSync(file), original);
  assert.ok(original.length > 250000);
  await fitExport(file, 2000, 250000);
  assert.ok(statSync(file).size <= 250000);
  assert.deepEqual(audio(), track);
});

test("story completion notifies the app only after the private output is ready", async (t) => {
  const r = runner();
  const job = { ...input, projectId: crypto.randomUUID(), revision: 2 };
  await r.submit(job);
  const saved = await r.status(job.id);
  saved.state = "running";
  const notices = [];
  r.ctx.waitUntil = (promise) => notices.push(promise);
  const put = mock.fn();
  r.env = {
    APP_ORIGIN: "https://app.invalid",
    APP_JOB_SECRET: "synthetic",
    OUTPUT: { put, delete: async () => {} },
  };
  let ready = false;
  r.containerFetch = async (url) =>
    url.endsWith("output")
      ? new Response(new Uint8Array(4), {
          headers: { "content-type": "video/mp4" },
        })
      : Response.json({
          ...job,
          state: ready ? "succeeded" : "running",
          progress: 52,
          metrics: { bytes: 4 },
        });
  const notify = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 204 }),
  );
  await r.tick(job.id);
  assert.equal((await r.status(job.id)).progress, 52);
  assert.equal(notify.mock.callCount(), 0);
  ready = true;
  await r.tick(job.id);
  await Promise.all(notices);
  assert.equal(put.mock.callCount(), 1);
  assert.equal((await r.status(job.id)).state, "succeeded");
  assert.equal(notify.mock.callCount(), 1);
  const [url, options] = notify.mock.calls[0].arguments;
  assert.equal(url, "https://app.invalid/api/story/advance");
  assert.equal(options.headers.authorization, "Bearer synthetic");
  assert.equal(options.headers["x-story-render"], job.id);
});
test("private scene reads are concurrent, bounded and deduplicated", async () => {
  const { prepareStory } = await import("./dispatch.mjs");
  const images = Array.from({ length: 4 }, () => crypto.randomUUID());
  const track = {
    style: "illustrated-memories",
    aspect: "portrait",
    version: "1",
    skillVersion: "1",
    durationMs: 5000,
    captions: [{ startMs: 0, endMs: 1000, text: "Hello" }],
    scenes: [...images, images[0]].map((image, i) => ({
      image,
      id: crypto.randomUUID(),
      startMs: i * 1000,
      endMs: (i + 1) * 1000,
      x: 50,
      y: 50,
    })),
  };
  let active = 0,
    peak = 0,
    reads = 0;
  const form = await prepareStory(
    {
      get: async (key) => {
        if (key.endsWith(".json")) return Response.json(track);
        if (key.includes("/visual/")) {
          reads++;
          peak = Math.max(peak, ++active);
          await new Promise((resolve) => setImmediate(resolve));
          active--;
        }
        return new Blob(["synthetic"]);
      },
    },
    { ...input, projectId: crypto.randomUUID(), durationMs: 5000 },
  );
  assert.equal(peak, 3);
  assert.equal(reads, 4);
  for (const id of images) assert.equal(await form.get(id).text(), "synthetic");
});
