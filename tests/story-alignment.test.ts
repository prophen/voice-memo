import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  alignStory,
  checkedAlignment,
} from "~/server/services/story-alignment";
import { transcribeTiming } from "~/server/openai";
import { readAudio } from "~/server/services/storage";
import sampleTiming from "./fixtures/sample-memo-timing.json";
import { sampleMemo } from "~/lib/sample-memo";
let db: DatabaseSync;
vi.mock("~/server/db", () => ({
  query: (sql: string, params: string[]) => db.prepare(sql).all(...params),
}));
vi.mock("~/server/openai", () => ({ transcribeTiming: vi.fn() }));
vi.mock("~/server/services/storage", () => ({ readAudio: vi.fn() }));
const segment = {
  start: 0.01,
  end: 0.2,
  text: "Olá!",
  avg_logprob: -0.2,
  compression_ratio: 1,
  no_speech_prob: 0.01,
};
const raw = {
  duration: 5,
  words: [
    { word: "Olá", start: 0.01, end: 0.2 },
    { word: "世界", start: 4.5, end: 4.98 },
  ],
  segments: [segment, { ...segment, start: 4.5, end: 4.98, text: "世界" }],
};
const run = () => alignStory("alice", "memo", "v1");
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const file of [
    "001_initial",
    "004_model_usage",
    "006_story_alignment",
  ]) {
    if (file === "004_model_usage")
      db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS account_deletions(owner_id TEXT PRIMARY KEY, requested_at INTEGER NOT NULL DEFAULT (unixepoch()))",
  );
  db.exec(readFileSync("migrations/016_age_access.sql", "utf8"));
  db.exec(`INSERT INTO memos(id,owner_id,status,created_at,updated_at,transcript,audio_key,audio_content_type,audio_bytes,duration_ms)
 VALUES('memo','alice','ready','v1','v1','Olá, 世界','original','audio/mp4',2,5000)`);
  vi.mocked(readAudio).mockResolvedValue(new Uint8Array([1, 2]));
  vi.mocked(transcribeTiming).mockResolvedValue(
    raw as Awaited<ReturnType<typeof transcribeTiming>>,
  );
});
afterEach(() => {
  db.close();
  vi.resetAllMocks();
});
it("preserves pauses and short clips without padding or stretching", () => {
  expect(checkedAlignment(raw, "Olá, 世界", 5000).captions).toEqual([
    { startMs: 10, endMs: 200, text: "Olá," },
    { startMs: 4500, endMs: 4980, text: "世界" },
  ]);
  expect(
    checkedAlignment(
      { duration: 0.2, segments: [segment], words: raw.words.slice(0, 1) },
      "Olá",
      200,
    ).captions[0]?.endMs,
  ).toBe(200);
});
it("preserves every line start and word in the live public M4A response", () => {
  const transcript = sampleMemo.lines.map((line) => line.text).join(" ");
  const { captions } = checkedAlignment(
    sampleTiming,
    transcript,
    sampleMemo.durationMs,
  );
  expect(captions.map((c) => c.text).join(" ")).toBe(transcript);
  for (const line of sampleMemo.lines) {
    const cue = captions.find(
      (c) => c.startMs === Math.round(line.start * 1000),
    );
    expect(cue).toBeDefined();
    expect(line.text.startsWith(cue!.text)).toBe(true);
  }
});
it("rejects isolated, reversed and overlapping zero-length word timings", () => {
  for (const start of [4.98, 4.99, 0.1]) {
    expect(() =>
      checkedAlignment(
        {
          ...raw,
          words: [
            raw.words[0],
            { word: "世界", start, end: Math.min(start, 4.98) },
          ],
        },
        "Olá 世界",
        5000,
      ),
    ).toThrow(/timing/);
  }
});
it.each([
  { avg_logprob: -2 },
  { compression_ratio: 3 },
  { no_speech_prob: 0.9 },
])(
  "requires review for low confidence %j only with matching words",
  (change) => {
    const timing = {
      ...raw,
      segments: [{ ...segment, ...change }, raw.segments[1]],
    };
    expect(checkedAlignment(timing, "Olá, 世界", 5000)).toEqual({
      ...checkedAlignment(raw, "Olá, 世界", 5000),
      reviewCaptions: true,
    });
    expect(() => checkedAlignment(timing, "Different words", 5000)).toThrow();
  },
);
it("keeps a word pinned to zero with speech starting at zero", () => {
  const timing = {
    duration: 5,
    segments: [{ ...segment, start: 0, end: 1, text: "We talked." }],
    words: [
      { word: "We", start: 0, end: 0 },
      { word: "talked", start: 0, end: 1 },
    ],
  };
  expect(checkedAlignment(timing, "We talked.", 5000).captions).toEqual([
    { text: "We talked.", startMs: 0, endMs: 1000 },
  ]);
  timing.words[1]!.start = 0.1;
  expect(() => checkedAlignment(timing, "We talked.", 5000)).toThrow(/timing/);
});
it("trims only measured end drift and flags the draft for review", () => {
  const timing = {
    ...raw,
    duration: 5.12,
    segments: [segment, { ...raw.segments[1], end: 5.12 }],
    words: [raw.words[0], { ...raw.words[1], end: 5.12 }],
  };
  const result = checkedAlignment(timing, "Olá 世界", 5000);
  expect(result.reviewCaptions).toBe(true);
  expect(result.captions.at(-1)).toEqual({
    text: "世界",
    startMs: 4500,
    endMs: 5000,
  });
  for (const duration of [5.11, 5.251])
    expect(() =>
      checkedAlignment({ ...timing, duration }, "Olá 世界", 5000),
    ).toThrow(/timing/);
});
it("blocks invalid confidence, overlapping, missing or out-of-media timestamps and changed words", () => {
  for (const change of [
    { no_speech_prob: 1.1 },
    { avg_logprob: undefined },
    { start: 0.1 },
    { end: 5.01 },
    { end: undefined },
  ])
    expect(() =>
      checkedAlignment(
        { ...raw, segments: [segment, { ...raw.segments[1], ...change }] },
        "Olá 世界",
        5000,
      ),
    ).toThrow();
  expect(() => checkedAlignment(raw, "Hello world", 5000)).toThrow(/differs/);
  expect(() => checkedAlignment(raw, "Olá 世界", 6000)).toThrow();
});
it.each([
  ["audio/mp4", "m4a"],
  ["audio/webm;codecs=opus", "webm"],
  ["audio/ogg;codecs=opus", "ogg"],
])("reads %s once and reuses owner-scoped timing", async (type, extension) => {
  db.prepare("UPDATE memos SET audio_content_type=?").run(type);
  await Promise.all([run(), run()]);
  await run();
  expect(transcribeTiming).toHaveBeenCalledWith(
    new Uint8Array([1, 2]),
    "recording." + extension,
    type,
  );
  expect(readAudio).toHaveBeenCalledTimes(1);
  await expect(alignStory("bob", "memo", "v1")).rejects.toThrow(/unavailable/);
  await expect(alignStory("alice", "memo", "v2")).rejects.toThrow(/changed/);
  db.exec("UPDATE memos SET transcript='New words'");
  await expect(run()).rejects.toThrow(/differs/);
  expect(db.prepare("SELECT * FROM story_alignments").all()).toEqual([]);
});
it("retries provider failures and removes cached timing on deletion", async () => {
  vi.mocked(transcribeTiming).mockRejectedValueOnce(new Error("offline"));
  await expect(run()).rejects.toThrow(/offline/);
  await run();
  db.exec("DELETE FROM memos");
  expect(db.prepare("SELECT * FROM story_alignments").all()).toEqual([]);
});
it("rejects a provider result arriving after source deletion", async () => {
  vi.mocked(transcribeTiming).mockImplementationOnce(async () => {
    db.exec("DELETE FROM memos");
    return raw as Awaited<ReturnType<typeof transcribeTiming>>;
  });
  await expect(run()).rejects.toThrow(/changed/);
});

it("uses measured words for the opening and breaks captions at pauses even within one segment", () => {
  const timed = {
    ...raw,
    segments: [{ ...segment, start: 0, end: 5, text: "Olá 世界" }],
    words: [
      { word: "Olá", start: 1.16, end: 1.5 },
      { word: "世", start: 4, end: 4.3 },
      { word: "界", start: 4.3, end: 4.5 },
    ],
  };
  expect(checkedAlignment(timed, "Olá 世界", 5000).captions).toEqual([
    { text: "Olá", startMs: 1160, endMs: 1500 },
    { text: "世界", startMs: 4000, endMs: 4500 },
  ]);
  expect(() =>
    checkedAlignment({ ...timed, words: undefined }, "Olá 世界", 5000),
  ).toThrow();
  expect(() =>
    checkedAlignment(
      {
        ...timed,
        words: [
          ...timed.words.slice(0, 2),
          { word: "界", start: 4.1, end: 4.5 },
        ],
      },
      "Olá 世界",
      5000,
    ),
  ).toThrow();
});

it("requires review for small differences, with the timing pass's own words and no invented times", () => {
  const saved = sampleMemo.lines.map((line) => line.text).join(" ");
  const original = checkedAlignment(sampleTiming, saved, sampleMemo.durationMs);
  const changed = saved.replace(/bakery/i, "baking");
  expect(changed).not.toBe(saved);
  expect(
    checkedAlignment(sampleTiming, changed, sampleMemo.durationMs),
  ).toEqual({ ...original, reviewCaptions: true });
  expect(
    checkedAlignment(sampleTiming, saved.toUpperCase(), sampleMemo.durationMs)
      .reviewCaptions,
  ).toBeUndefined();
  expect(() =>
    checkedAlignment(
      sampleTiming,
      "An unrelated recording about something else.",
      sampleMemo.durationMs,
    ),
  ).toThrow(/differs/);
  expect(() =>
    checkedAlignment(
      { ...sampleTiming, words: sampleTiming.words.slice(1) },
      changed,
      sampleMemo.durationMs,
    ),
  ).toThrow(/differs/);
});

it("groups a zero-length onset forward without covering a pause or moving speech", () => {
  const timing = {
    duration: 12.5,
    segments: [
      { ...segment, start: 5.72, end: 7.5, text: "We waited." },
      { ...segment, start: 9.1, end: 12.42, text: "Then we left." },
    ],
    words: [
      { word: "We", start: 5.72, end: 6.4 },
      { word: "waited", start: 6.4, end: 7.5 },
      { word: "Then", start: 9.1, end: 9.1 },
      { word: "we", start: 9.1, end: 9.38 },
      { word: "left", start: 9.38, end: 12.42 },
    ],
  };
  const runCheck = (words: typeof timing.words) =>
    checkedAlignment({ ...timing, words }, "We waited. Then we left.", 12500);
  const expected = [
    { startMs: 5720, endMs: 7500, text: "We waited." },
    { startMs: 9100, endMs: 12420, text: "Then we left." },
  ];
  expect(runCheck(timing.words).captions).toEqual(expected);
  const chain = timing.words.map((w, i) =>
    i === 3 ? { ...w, end: 9.1 } : i === 4 ? { ...w, start: 9.1 } : w,
  );
  expect(runCheck(chain).captions).toEqual(expected);
  for (const start of [9.099, 9.101]) {
    expect(() =>
      runCheck(timing.words.map((w, i) => (i === 3 ? { ...w, start } : w))),
    ).toThrow(/timing/);
  }
  expect(() =>
    runCheck(chain.map((w, i) => (i === 4 ? { ...w, end: 9.1 } : w))),
  ).toThrow(/timing/);
});

it("times a whole memo longer than one video so a part can be chosen later", () => {
  const long = {
    duration: 250,
    words: [
      { word: "Early", start: 1, end: 1.5 },
      { word: "late.", start: 240, end: 240.6 },
    ],
    segments: [
      {
        start: 1,
        end: 240.6,
        text: "Early late.",
        avg_logprob: -0.2,
        compression_ratio: 1.1,
        no_speech_prob: 0.01,
      },
    ],
  };
  expect(checkedAlignment(long, "Early late.", 250000)).toMatchObject({
    durationMs: 250000,
    captions: [
      { startMs: 1000, endMs: 1500, text: "Early" },
      { startMs: 240000, endMs: 240600, text: "late." },
    ],
  });
});
