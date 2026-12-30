import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as video from "~/lib/story-video";
import { renderPollMs, storyVideos } from "~/server/services/story-videos";
import {
  recoverableTiming,
  saveCaptionDraft,
} from "~/server/services/story-draft";

let db: DatabaseSync;
vi.mock("~/server/db", () => ({
  query: (sql: string, params: string[]) => db.prepare(sql).all(...params),
}));
const alice = storyVideos("alice"),
  bob = storyVideos("bob");
const memoId = crypto.randomUUID();
const settings = {
  version: 1,
  style: "illustrated-memories",
  aspect: "portrait",
  skillVersion: "1",
  templateVersion: "2",
  plannerModel: "planner-v1",
  imageModel: "images-v1",
} as const;
const scene = {
  id: crypto.randomUUID(),
  startMs: 0,
  endMs: 1000,
  description: "Garden",
  assetIds: [],
  personIds: [],
};
const caption = { startMs: 50, endMs: 900, text: "Hello" };
const board = {
  version: 1 as const,
  durationMs: 1000,
  scenes: [scene],
  captions: [caption],
  people: [],
};
const photo = {
  version: 1,
  id: crypto.randomUUID(),
  kind: "photo",
  mime: "image/jpeg",
  bytes: 512,
  width: 640,
  height: 480,
} as const;
const output = {
  version: 1,
  id: crypto.randomUUID(),
  mime: "video/mp4",
  bytes: 1234,
  durationMs: 1000,
  width: 1080,
  height: 1920,
  fps: 30,
} as const;
const success = { state: "succeeded", output } as const;
const usage = {
  version: 1 as const,
  eventId: crypto.randomUUID(),
  model: null,
  inputTokens: 0,
  outputTokens: 0,
  images: 0,
  elapsedMs: 300,
  costMicros: null,
};
function migration(name: string) {
  return readFileSync("migrations/" + name + ".sql", "utf8");
}
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(migration("001_initial"));
  db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
  for (const name of ["002_accounts", "003_delight", "004_model_usage"])
    db.exec(migration(name));
  db.prepare(
    `INSERT INTO memos(id,owner_id,created_at,updated_at,status,audio_key,duration_ms,transcript)
 VALUES(?,'alice','v1','v1','ready','original',1000,'Hello')`,
  ).run(memoId);
  // Exercise the runner's statement boundaries and retry after partial application.
  const sql = migration("005_story_videos");
  for (const statement of sql
    .split(/;(?=\s*(?:CREATE|--|$))/)
    .filter((s) => s.trim()))
    db.prepare(statement).run();
  db.exec(sql);
  db.exec(migration("007_story_media"));
  db.exec(migration("008_story_limits"));
  db.exec(migration("009_story_dispatch"));
  db.exec(migration("010_story_shares"));
  db.exec(migration("011_story_batches"));
  db.exec(migration("012_story_avatars"));
  db.exec(
    "CREATE TABLE IF NOT EXISTS account_deletions(owner_id TEXT PRIMARY KEY, requested_at INTEGER NOT NULL DEFAULT (unixepoch()))",
  );
  db.exec(readFileSync("migrations/016_age_access.sql", "utf8"));
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});
async function draft() {
  const project = await alice.create(memoId, settings);
  expect(project).toMatchObject({
    revision: 0,
    sourceRevision: "v1",
    durationMs: 1000,
  });
  return project!.id;
}
async function renderJob() {
  const projectId = await draft();
  expect(await alice.save(projectId, 0, board)).toBe(1);
  const request = {
    version: 1,
    phase: "render",
    projectId,
    revision: 1,
    idempotencyKey: "export-1",
  } as const;
  const job = await alice.enqueue(request);
  return { request, id: job!.id, projectId };
}

it("leaves existing recordings intact and rejects unknown or excessive durations", async () => {
  expect(db.prepare("SELECT * FROM story_projects").all()).toEqual([]);
  expect(db.prepare("SELECT audio_key FROM memos").get()?.audio_key).toBe(
    "original",
  );
  for (const ms of [null, 0]) {
    db.prepare("UPDATE memos SET duration_ms=?").run(ms);
    await expect(alice.create(memoId, settings)).rejects.toThrow();
  }
  // A longer recording needs a chosen part.
  db.exec("UPDATE memos SET duration_ms=180001");
  expect(await alice.create(memoId, settings)).toBeNull();
  db.exec("UPDATE memos SET duration_ms=180000");
  expect(await alice.create(memoId, settings)).toMatchObject({
    durationMs: 180000,
  });
});
it("makes a video from up to three minutes of a longer recording", async () => {
  db.exec("UPDATE memos SET duration_ms=250000");
  const part = (startMs: number, endMs: number) => ({
    ...settings,
    clip: { startMs, endMs },
  });
  for (const [start, end] of [
    [0, 180001],
    [1000, 5999],
  ] as const)
    await expect(alice.create(memoId, part(start, end))).rejects.toThrow();
  // A part past the end of the recording is refused.
  expect(await alice.create(memoId, part(100000, 250001))).toBeNull();
  const project = await alice.create(memoId, part(40000, 220000));
  expect(project).toMatchObject({
    durationMs: 180000,
    settings: { clip: { startMs: 40000, endMs: 220000 } },
  });
  expect(await alice.get(project!.id)).toMatchObject({
    durationMs: 180000,
    settings: { clip: { startMs: 40000, endMs: 220000 } },
  });
  // A changed source still retires the project.
  db.exec("UPDATE memos SET duration_ms=240000");
  expect(await alice.get(project!.id)).toBeNull();
});
it("builds the saved-caption draft from the chosen part only", async () => {
  db.exec(migration("006_story_alignment"));
  db.exec("UPDATE memos SET duration_ms=250000");
  const project = await alice.create(memoId, {
    ...settings,
    clip: { startMs: 40000, endMs: 220000 },
  });
  db.prepare(
    `INSERT INTO story_alignments(memo_id,owner_id,source_revision,alignment_json) VALUES(?,'alice','v1',?)`,
  ).run(
    memoId,
    JSON.stringify({
      version: 1,
      model: "whisper-1",
      durationMs: 250000,
      captions: [
        { startMs: 1000, endMs: 4000, text: "Before." },
        { startMs: 42000, endMs: 45000, text: "Inside." },
        { startMs: 230000, endMs: 233000, text: "After." },
      ],
    }),
  );
  const job = await alice.enqueue({
    version: 1,
    projectId: project!.id,
    revision: 0,
    phase: "plan",
    idempotencyKey: "plan-1",
  });
  const claimed = await alice.claim(job!.id);
  await alice.finish(job!.id, claimed!.attempt, {
    state: "failed",
    error: "unavailable",
  });
  expect(await recoverableTiming("alice", project!.id)).toMatchObject({
    durationMs: 180000,
    captions: [{ startMs: 2000, endMs: 5000, text: "Inside." }],
  });
  expect(await saveCaptionDraft("alice", project!.id)).toBe(1);
  expect(await alice.load(project!.id, 1)).toMatchObject({
    durationMs: 180000,
    captions: [{ startMs: 2000, endMs: 5000, text: "Inside." }],
  });
});
it("rejects invalid timelines, versions, references and excessive manifests", () => {
  for (const changes of [
    { version: 2 },
    { scenes: [] },
    { scenes: [{ ...scene, endMs: 999 }] },
    { captions: [caption, caption] },
    { captions: [{ ...caption, endMs: 1001 }] },
    { scenes: [{ ...scene, personIds: [crypto.randomUUID()] }] },
    {
      durationMs: 61000,
      scenes: Array.from({ length: 61 }, (_, i) => ({
        ...scene,
        id: crypto.randomUUID(),
        startMs: i * 1000,
        endMs: (i + 1) * 1000,
      })),
    },
  ]) {
    expect(video.storyboard.safeParse({ ...board, ...changes }).success).toBe(
      false,
    );
  }
  for (const changes of [
    { url: "https://example.org" },
    { bytes: 20971521 },
    { mime: "image/svg+xml" },
  ])
    expect(video.asset.safeParse({ ...photo, ...changes }).success).toBe(false);
});
it("isolates projects, assets, revisions, jobs and usage by owner", async () => {
  const { id, projectId, request } = await renderJob();
  expect(await bob.create(memoId, settings)).toBeNull();
  expect(await bob.get(projectId)).toBeNull();
  expect(await bob.load(projectId, 1)).toBeNull();
  expect(await bob.save(projectId, 1, board)).toBeNull();
  expect(await bob.registerAsset(projectId, 1, photo)).toBe(false);
  expect(await alice.registerAsset(projectId, 1, photo)).toBe(true);
  expect(await bob.assets(projectId)).toEqual([]);
  expect(await bob.enqueue(request)).toBeNull();
  expect(await bob.getJob(id)).toBeNull();
  expect(await bob.claim(id)).toBeNull();
  await alice.claim(id);
  expect(await bob.heartbeat(id, 1)).toBe(false);
  expect(await bob.recordUsage(id, 1, usage)).toBe(false);
  expect(await bob.finish(id, 1, success)).toBe(false);
  expect(await bob.cancel(id)).toBe(false);
  expect(await bob.remove(projectId)).toBe(false);
  expect(await alice.getJob(id)).toMatchObject({ state: "running" });
});
it("binds permission-confirmed private references to the assigned person and project", async () => {
  const id = await draft(),
    other = await draft();
  const person = {
    id: crypto.randomUUID(),
    label: "Sam",
    permissionConfirmed: true as const,
    referenceIds: [photo.id],
  };
  const reference = {
    ...photo,
    kind: "reference",
    personId: person.id,
    permissionConfirmed: true,
  } as const;
  const assigned = {
    ...board,
    people: [person],
    scenes: [{ ...scene, personIds: [person.id] }],
  };
  expect(
    video.asset.safeParse({ ...reference, permissionConfirmed: false }).success,
  ).toBe(false);
  await alice.registerAsset(id, 0, reference);
  await expect(alice.save(other, 0, assigned)).rejects.toThrow(
    "Invalid person",
  );
  await expect(
    alice.save(id, 0, {
      ...board,
      scenes: [{ ...scene, assetIds: [photo.id] }],
    }),
  ).rejects.toThrow("Invalid scene");
  expect(await alice.save(id, 0, assigned)).toBe(1);
  expect(await alice.load(id, 1)).toEqual(assigned);
});
it("allows one concurrent edit and fences obsolete jobs", async () => {
  const { projectId, id, request } = await renderJob();
  await alice.claim(id);
  const edit = { ...board, scenes: [{ ...scene, description: "New" }] };
  expect(
    await Promise.all([
      alice.save(projectId, 1, edit),
      alice.save(projectId, 1, edit),
    ]),
  ).toEqual([2, null]);
  expect(await alice.load(projectId, 1)).toEqual(board);
  expect(await alice.load(projectId, 2)).toEqual(edit);
  expect(await alice.getJob(id)).toMatchObject({ state: "cancelled" });
  expect(await alice.finish(id, 1, success)).toBe(false);
  expect(await alice.enqueue(request)).toBeNull();
  expect(await alice.registerAsset(projectId, 1, photo)).toBe(false);
});
it("deduplicates requests and metering, fences expired attempts and stores one matching render", async () => {
  vi.useFakeTimers();
  const { id, request } = await renderJob();
  expect(await alice.enqueue(request)).toMatchObject({ id });
  expect(await alice.claim(id)).toMatchObject({ attempt: 1 });
  expect(await alice.claim(id)).toBeNull();
  vi.advanceTimersByTime(61000);
  expect(await alice.finish(id, 1, success)).toBe(false);
  expect(await alice.claim(id)).toMatchObject({ attempt: 2 });
  expect(await alice.heartbeat(id, 1)).toBe(false);
  expect(await alice.heartbeat(id, 2)).toBe(true);
  expect(await alice.recordUsage(id, 2, usage)).toBe(true);
  expect(await alice.recordUsage(id, 2, usage)).toBe(false);
  expect(await alice.finish(id, 1, success)).toBe(false);
  expect(
    await alice.finish(id, 2, {
      ...success,
      output: { ...output, durationMs: 990 },
    }),
  ).toBe(false);
  expect(await alice.finish(id, 2, success)).toBe(true);
  expect(await alice.finish(id, 2, success)).toBe(false);
  expect(await alice.cancel(id)).toBe(false);
  expect(await alice.getJob(id)).toMatchObject({ state: "succeeded", output });
});
it("invalidates work on transcript change but leaves text sharing independent", async () => {
  const { projectId, id } = await renderJob();
  db.exec("UPDATE memos SET share_token='public'");
  expect(await alice.get(projectId)).toMatchObject({ revision: 1 });
  db.exec("UPDATE memos SET transcript='Changed'");
  expect(await alice.get(projectId)).toBeNull();
  expect(await alice.claim(id)).toBeNull();
  expect(await alice.save(projectId, 1, board)).toBeNull();
});
it.each(["memo", "project"])(
  "cancels jobs and queues cleanup on %s deletion, including late callbacks",
  async (kind) => {
    const { projectId, id, request } = await renderJob();
    await alice.registerAsset(projectId, 1, photo);
    await alice.claim(id);
    const queued = await alice.enqueue({ ...request, idempotencyKey: "next" });
    if (kind === "memo") db.exec("DELETE FROM memos");
    else expect(await alice.remove(projectId)).toBe(true);
    expect(await alice.finish(id, 1, success)).toBe(false);
    expect(await alice.claim(queued!.id)).toBeNull();
    expect(await alice.getJob(id)).toBeNull();
    expect(await alice.enqueue(request)).toBeNull();
    expect(await alice.remove(projectId)).toBe(false);
    expect(db.prepare("SELECT state FROM story_jobs").all()).toEqual([
      { state: "cancelled" },
      { state: "cancelled" },
    ]);
    expect(
      db.prepare("SELECT owner_id,project_id FROM story_cleanup").all(),
    ).toEqual([{ owner_id: "alice", project_id: projectId }]);
    for (const table of ["story_projects", "story_revisions", "story_assets"])
      expect(db.prepare("SELECT * FROM " + table).all()).toEqual([]);
  },
);

it("limits the project inventory even across storyboard revisions", async () => {
  const id = await draft();
  for (let i = 0; i < video.maxAssets; i++) {
    expect(
      await alice.registerAsset(id, 0, { ...photo, id: crypto.randomUUID() }),
    ).toBe(true);
  }
  await alice.save(id, 0, board);
  expect(await alice.registerAsset(id, 1, photo)).toBe(false);
});
it("retains only safe failure codes and rejects late updates after cancellation", async () => {
  const { id, request } = await renderJob();
  await alice.claim(id);
  expect(await alice.finish(id, 1, { state: "failed", error: "timeout" })).toBe(
    true,
  );
  expect(await alice.getJob(id)).toMatchObject({
    state: "failed",
    error: "timeout",
    output: null,
  });
  expect(await alice.claim(id)).toBeNull();
  const retry = await alice.enqueue({ ...request, idempotencyKey: "retry" });
  await alice.claim(retry!.id);
  expect(await alice.cancel(retry!.id)).toBe(true);
  expect(await alice.finish(retry!.id, 1, success)).toBe(false);
});

it("retires replaced photos and invalidates only affected illustrations", async () => {
  const id = await draft();
  const person = {
    id: crypto.randomUUID(),
    label: "A",
    permissionConfirmed: true as const,
    referenceIds: [photo.id],
  };
  const reference = {
    ...photo,
    kind: "reference",
    personId: person.id,
    permissionConfirmed: true,
  } as const;
  const second = { ...scene, id: crypto.randomUUID(), startMs: 500 };
  const firstImage = {
    ...photo,
    id: crypto.randomUUID(),
    kind: "illustration",
    model: "v1",
    promptVersion: "1",
    sceneId: scene.id,
  } as const;
  const secondImage = {
    ...firstImage,
    id: crypto.randomUUID(),
    sceneId: second.id,
  };
  for (const item of [reference, firstImage, secondImage])
    await alice.registerAsset(id, 0, item);
  const assigned = {
    ...board,
    people: [person],
    scenes: [
      {
        ...scene,
        endMs: 500,
        personIds: [person.id],
        assetIds: [firstImage.id],
      },
      { ...second, assetIds: [secondImage.id] },
    ],
  };
  await alice.save(id, 0, assigned);
  const replacement = { ...reference, id: crypto.randomUUID() };
  await alice.registerAsset(id, 1, replacement);
  await alice.save(id, 1, {
    ...assigned,
    people: [{ ...person, referenceIds: [replacement.id] }],
  });
  const current = await alice.load(id, 2);
  expect(current?.scenes.map((s) => s.assetIds)).toEqual([
    [],
    [secondImage.id],
  ]);
  expect((await alice.assets(id)).map((a) => a.id)).not.toContain(reference.id);
  expect(
    db.prepare("SELECT asset_id FROM story_asset_cleanup").get()?.asset_id,
  ).toBe(reference.id);
});
it("does not contact storage for unowned or misclassified private references", async () => {
  const { readImage, storeImage } =
    await import("~/server/services/story-media");
  const id = await draft();
  const reference = {
    ...photo,
    kind: "reference",
    personId: crypto.randomUUID(),
    permissionConfirmed: true,
  } as const;
  await alice.registerAsset(id, 0, reference);
  await expect(readImage("bob", id, reference.id, "reference")).rejects.toThrow(
    "Unknown image",
  );
  await expect(readImage("alice", id, reference.id, "visual")).rejects.toThrow(
    "Unknown image",
  );
  const metadata = {
    kind: "reference",
    personId: reference.personId,
    permissionConfirmed: true,
  } as const;
  await expect(
    storeImage("bob", id, 0, metadata, "image/jpeg", new Uint8Array(1)),
  ).rejects.toThrow("unavailable");
  await expect(
    storeImage(
      "alice",
      id,
      0,
      metadata,
      "image/jpeg",
      new Uint8Array(8 * 1024 * 1024 + 1),
    ),
  ).rejects.toThrow("Invalid image");
});

it("reserves one image operation per live owner job and limits regeneration", async () => {
  const { reserveImage } = await import("~/server/services/story-images");
  const id = await draft();
  await alice.save(id, 0, board);
  for (let i = 0; i < 5; i++) {
    const request = await alice.enqueue({
      version: 1,
      projectId: id,
      revision: 1,
      phase: "generate",
      idempotencyKey: scene.id + "." + i,
    });
    const job = await alice.claim(request!.id);
    expect(await reserveImage("bob", job!, scene.id)).toBe(false);
    expect(await reserveImage("alice", job!, scene.id)).toBe(i < 4);
    expect(await reserveImage("alice", job!, scene.id)).toBe(false);
    await alice.cancel(job!.id);
  }
});

it("publishes the revision and job atomically and refuses stale, duplicate or foreign results", async () => {
  const projectId = await draft();
  const input = {
    version: 1,
    projectId,
    revision: 0,
    phase: "plan",
    idempotencyKey: "plan",
  } as const;
  const task = await alice.enqueue(input, true);
  expect(
    await alice.enqueue({ ...input, idempotencyKey: "other" }, true),
  ).toBeNull();
  expect(await alice.enqueue(input, true)).toMatchObject({ id: task!.id });
  const running = await alice.claim(task!.id);
  expect(await bob.publish(running!, board)).toBe(false);
  expect(await alice.publish(running!, board)).toBe(true);
  expect(await alice.getJob(task!.id)).toMatchObject({ state: "succeeded" });
  expect(await alice.publish(running!, board)).toBe(false);
  expect(await alice.load(projectId, 1)).toEqual(board);
  expect(await alice.list(memoId)).toEqual([projectId]);
  expect(await bob.list(memoId)).toEqual([]);
  expect(await bob.jobs(projectId)).toEqual([]);
});

it("binds a link to one completed job and retries failed deletion without restoring access", async () => {
  const { shareVideo, sharedVideo, revokeVideo } =
    await import("~/server/services/story-shares");
  const { cleanupStories } = await import("~/server/services/story-cleanup");
  const { withRuntimeEnv } = await import("~/server/runtime");
  const { id, projectId } = await renderJob();
  expect(await shareVideo("alice", id, 1)).toBeUndefined();
  await alice.claim(id);
  await alice.finish(id, 1, { state: "succeeded", output: { ...output, id } });
  expect(await shareVideo("bob", id, 1)).toBeUndefined();
  const token = await shareVideo("alice", id, null);
  expect(await revokeVideo("bob", id)).toBe(false);
  await alice.save(projectId, 1, board);
  expect(await sharedVideo(token!)).toMatchObject({
    job: id,
    project: projectId,
  });
  await alice.remove(projectId);
  expect(await sharedVideo(token!)).toBeUndefined();
  let fail = true;
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) =>
      (url instanceof Request ? url.url : url.toString()).includes("/scan?")
        ? Response.json({ cursor: "", keys: [] })
        : new Response(null, { status: fail ? 503 : 204 }),
    );
  const clean = () =>
    withRuntimeEnv(
      {
        STORY_MEDIA_ORIGIN: "https://example.invalid",
        STORY_MEDIA_SECRET: "dummy",
      },
      cleanupStories,
    );
  await expect(clean()).rejects.toThrow(/pending/);
  expect(db.prepare("SELECT * FROM story_cleanup").all()).toHaveLength(1);
  fail = false;
  await clean();
  expect(db.prepare("SELECT * FROM story_cleanup").all()).toHaveLength(0);
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it("keeps older exports available to revoke after newer attempts fill the activity list", async () => {
  const { id, projectId } = await renderJob();
  await alice.claim(id);
  await alice.finish(id, 1, { state: "succeeded", output: { ...output, id } });
  const insert = db.prepare(
    "INSERT INTO story_jobs(id,owner_id,project_id,revision,phase,idempotency_key,state) VALUES(?,'alice',?,1,'generate',?,'cancelled')",
  );
  for (let i = 0; i < 51; i++)
    insert.run(crypto.randomUUID(), projectId, "test" + i);
  const recent = await alice.jobs(projectId);
  expect(recent).toHaveLength(51);
  expect(recent.at(-1)?.output?.id).toBe(id);
  expect(await bob.jobs(projectId)).toEqual([]);
});

it("keeps caption choices on their own revision and rejects unrecognized styles", async () => {
  const project = await alice.create(memoId, {
    ...settings,
    style: "caption-story",
    imageModel: null,
  });
  const id = project!.id;
  expect(await alice.save(id, 0, board)).toBe(1);
  const appearance = { font: "Serif", palette: "Paper" } as const;
  expect(await alice.save(id, 1, { ...board, appearance })).toBe(2);
  expect((await alice.load(id, 1))?.appearance).toBeUndefined();
  expect((await alice.load(id, 2))?.appearance).toEqual(appearance);
  expect(await bob.load(id, 2)).toBeNull();
  expect(
    video.captionAppearance.safeParse({ ...appearance, font: "url(unsafe)" })
      .success,
  ).toBe(false);
});

it("shares image allowances across single and batch jobs, including failed attempts", async () => {
  const { reserveImage } = await import("~/server/services/story-images");
  const projectId = await draft();
  await alice.save(projectId, 0, board);
  for (const [i, key] of [
    "batch.3.a",
    scene.id + ".b",
    "batch.3.c",
    "batch.3.d",
    scene.id + ".e",
  ].entries()) {
    const task = await alice.enqueue({
      version: 1,
      projectId,
      revision: 1,
      phase: "generate",
      idempotencyKey: key,
    });
    const job = (await alice.claim(task!.id))!;
    expect(await reserveImage("alice", job, scene.id)).toBe(i < 4);
    expect(await reserveImage("alice", job, scene.id)).toBe(false);
    await alice.cancel(job.id);
    expect(await reserveImage("alice", job, crypto.randomUUID())).toBe(false);
  }
});

it("only a deferred render can be claimed early by the completion callback", async () => {
  const projectId = await draft();
  await alice.save(projectId, 0, board);
  const job = await alice.enqueue({
    version: 1,
    projectId,
    revision: 1,
    phase: "render",
    idempotencyKey: crypto.randomUUID(),
  });
  const id = job!.id;
  expect(await alice.claim(id, 240000, true)).toBeNull();
  const running = await alice.claim(id, 240000);
  expect(await alice.claim(id, 240000, true)).toBeNull();
  await alice.defer(running!, renderPollMs);
  expect(await bob.claim(id, 240000, true)).toBeNull();
  expect(await alice.claim(id, 240000, true)).toMatchObject({ attempt: 2 });
  expect(await alice.claim(id, 240000, true)).toBeNull();
});

it("shares the daily image cap with avatar drafts and isolates owners", async () => {
  const { reserveImage } = await import("~/server/services/story-images");
  const projectId = await draft();
  await alice.save(projectId, 0, board);
  const request = await alice.enqueue({
    version: 1,
    projectId,
    revision: 1,
    phase: "generate",
    idempotencyKey: "batch.2.synthetic",
  });
  const job = await alice.claim(request!.id);
  const add = db.prepare(
    "INSERT INTO story_avatar_requests VALUES(?,?,date('now'))",
  );
  for (let i = 0; i < 29; i++) add.run("alice", crypto.randomUUID());
  add.run("bob", crypto.randomUUID());
  expect(await reserveImage("alice", job!, scene.id)).toBe(true);
  expect(await reserveImage("alice", job!, crypto.randomUUID())).toBe(false);
});

it("preserves library sheets during inventory sweeps and queues retired sheets for cleanup", async () => {
  const { cleanupStories } = await import("~/server/services/story-cleanup");
  const { withRuntimeEnv } = await import("~/server/runtime");
  const folder = crypto.randomUUID(),
    id = crypto.randomUUID(),
    abandoned = crypto.randomUUID();
  db.prepare(
    "INSERT INTO story_avatars(id,owner_id,folder,label,bytes) VALUES(?,'alice',?,'Alex',3)",
  ).run(id, folder);
  const erased: string[] = [];
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const path = new URL(
        input instanceof Request ? input.url : input.toString(),
      ).pathname;
      if (path === "/private/scan")
        return Response.json({
          cursor: "",
          keys: [id, abandoned].map(
            (key) => "story-videos/" + folder + "/reference/" + key,
          ),
        });
      erased.push(path);
      return new Response(null, { status: 204 });
    });
  try {
    await withRuntimeEnv(
      {
        STORY_MEDIA_ORIGIN: "https://example.invalid",
        STORY_MEDIA_SECRET: "dummy",
      },
      cleanupStories,
    );
    expect(erased).toEqual(["/private/" + folder + "/reference/" + abandoned]);
    db.prepare("DELETE FROM story_avatars WHERE id=?").run(id);
    expect(
      db.prepare("SELECT asset_id FROM story_asset_cleanup").get()?.asset_id,
    ).toBe(id);
  } finally {
    fetcher.mockRestore();
  }
});

it("exempts only the configured image owner while preserving reservations and other limits", async () => {
  const { withRuntimeEnv } = await import("~/server/runtime");
  const { unlimitedImages, reserveModelOperation } =
    await import("~/server/services/model-usage");
  const { reserveImage } = await import("~/server/services/story-images");
  const projectId = await draft();
  await alice.save(projectId, 0, board);
  for (const setting of [undefined, "", "*", "bob"]) {
    expect(
      withRuntimeEnv({ STORY_UNLIMITED_IMAGE_OWNER_ID: setting }, () =>
        unlimitedImages("alice"),
      ),
    ).toBe(false);
  }
  db.exec(
    "INSERT INTO model_usage VALUES('alice',date('now'),100),('bob',date('now'),100)",
  );
  await withRuntimeEnv(
    { STORY_UNLIMITED_IMAGE_OWNER_ID: "alice" },
    async () => {
      await reserveModelOperation("alice", "image");
      await expect(reserveModelOperation("alice")).rejects.toThrow(
        "Daily AI limit",
      );
      await expect(reserveModelOperation("bob", "image")).rejects.toThrow(
        "Daily AI limit",
      );
      const request = {
        version: 1,
        projectId,
        revision: 1,
        phase: "generate",
      } as const;
      for (let i = 0; i < 32; i++) {
        const idempotencyKey =
          (i % 2 ? scene.id : "batch.2") + "." + crypto.randomUUID();
        const task = await alice.enqueue({ ...request, idempotencyKey }, true);
        const job = (await alice.claim(task!.id))!;
        expect(await reserveImage("alice", job, scene.id)).toBe(true);
        expect(await reserveImage("alice", job, scene.id)).toBe(false);
        expect(
          await alice.enqueue(
            { ...request, idempotencyKey: crypto.randomUUID() },
            true,
          ),
        ).toBeNull();
        await alice.cancel(job.id);
      }
      expect(
        db
          .prepare(
            "SELECT count(*) AS n FROM story_daily_images WHERE owner_id='alice'",
          )
          .get()?.n,
      ).toBe(32);
      for (let i = 0; i < 6; i++) {
        const task = await alice.enqueue(
          { ...request, phase: "render", idempotencyKey: crypto.randomUUID() },
          true,
        );
        if (i === 5) expect(task).toBeNull();
        else await alice.cancel(task!.id);
      }
    },
  );
});
