import { expect, it, vi } from "vitest";
import { draftFromCaptions } from "~/server/services/story-draft";
vi.mock("~/server/db", () => ({ query: vi.fn() }));
it("prefers a speech pause over a nearby cut and preserves all captions and review requirements", () => {
  const captions = [
    { startMs: 300, endMs: 5000, text: "We found a place." },
    { startMs: 6800, endMs: 8050, text: "At the market" },
    { startMs: 8100, endMs: 14800, text: "we sold the last loaf." },
  ];
  const board = draftFromCaptions({
    captions,
    durationMs: 16000,
    reviewCaptions: true,
  });
  expect(board.captions).toEqual(captions);
  expect(board.reviewCaptions).toBe(true);
  expect(board.scenes).toMatchObject([
    {
      startMs: 0,
      endMs: 6800,
      description: "We found a place.",
      direction: { transition: "cut" },
    },
    {
      startMs: 6800,
      endMs: 16000,
      description: "At the market we sold the last loaf.",
      direction: { transition: "fade" },
    },
  ]);
});
it("caps longer drafts at twelve shots and never drops speech or assigns people", () => {
  const captions = Array.from({ length: 60 }, (_, i) => ({
    startMs: i * 3000,
    endMs: i * 3000 + 2000,
    text: "Line " + i,
  }));
  const { scenes } = draftFromCaptions({ durationMs: 180000, captions });
  expect(scenes).toHaveLength(12);
  expect(scenes.map((s) => s.description).join(" ")).toBe(
    captions.map((c) => c.text).join(" "),
  );
  expect(scenes.every((s) => !s.personIds.length && !s.assetIds.length)).toBe(
    true,
  );
});
