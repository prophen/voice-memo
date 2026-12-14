import { expect, it } from "vitest";
import { clip, clipCaptions, settings } from "~/lib/story-video";
import { projectTimeline } from "../renderer/template.mjs";

const timing = {
  durationMs: 250000,
  captions: [
    { startMs: 1000, endMs: 4000, text: "Before the part." },
    { startMs: 39000, endMs: 41000, text: "Across the start." },
    { startMs: 42000, endMs: 45000, text: "Inside the part." },
    { startMs: 219000, endMs: 220000, text: "Ends at the edge." },
    { startMs: 230000, endMs: 233000, text: "After the part." },
  ],
};

it("keeps only captions spoken inside the part, timed from its start", () => {
  expect(clipCaptions(timing)).toBe(timing);
  const part = clipCaptions(timing, { startMs: 40000, endMs: 220000 });
  expect(part.durationMs).toBe(180000);
  expect(part.captions).toEqual([
    { startMs: 2000, endMs: 5000, text: "Inside the part." },
    { startMs: 179000, endMs: 180000, text: "Ends at the edge." },
  ]);
  // A caption only partly inside the audio is left out and asks for review.
  expect(part.reviewCaptions).toBe(true);
  const clean = clipCaptions(timing, { startMs: 41000, endMs: 221000 });
  expect(clean.reviewCaptions).toBeUndefined();
  expect(
    clipCaptions(
      { ...timing, reviewCaptions: true },
      { startMs: 41000, endMs: 221000 },
    ).reviewCaptions,
  ).toBe(true);
  expect(() => clipCaptions(timing, { startMs: 5000, endMs: 38000 })).toThrow(
    /No speech is fully inside/,
  );
});

it("limits a part to between 5 seconds and 3 minutes of a 15-minute memo", () => {
  for (const [startMs, endMs, ok] of [
    [0, 180000, true],
    [720000, 900000, true],
    [0, 4999, false],
    [0, 180001, false],
    [900000, 905000, false],
    [-1, 10000, false],
  ] as const)
    expect(clip.safeParse({ startMs, endMs }).success).toBe(ok);
});

it("tells the renderer where the part starts in the original recording", () => {
  const config = settings.parse({
    version: 1,
    style: "caption-story",
    aspect: "portrait",
    skillVersion: "2",
    templateVersion: "2",
    plannerModel: "planner",
    imageModel: null,
  });
  const board = {
    version: 1 as const,
    durationMs: 6000,
    people: [],
    captions: [{ startMs: 0, endMs: 1000, text: "Hello" }],
    scenes: [
      {
        id: crypto.randomUUID(),
        startMs: 0,
        endMs: 6000,
        description: "A line",
        assetIds: [],
        personIds: [],
        direction: { motion: "hold" as const, transition: "cut" as const },
      },
    ],
  };
  expect(projectTimeline(config, board).audioStartMs).toBeUndefined();
  expect(
    projectTimeline({ ...config, clip: { startMs: 0, endMs: 6000 } }, board)
      .audioStartMs,
  ).toBeUndefined();
  expect(
    projectTimeline(
      { ...config, clip: { startMs: 40000, endMs: 46000 } },
      board,
    ).audioStartMs,
  ).toBe(40000);
});
