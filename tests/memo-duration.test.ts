// @vitest-environment jsdom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MemoDetail } from "~/components/memo-detail";

vi.mock("~/components/navigation", () => ({
  Link: "a",
  useRouter: () => ({}),
}));
vi.mock("~/components/story-video", () => ({ StoryVideo: () => null }));
vi.mock("~/components/memo-tools", () => ({ MemoTools: () => null }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("~/trpc/react", () => {
  const mutation = { useMutation: () => ({}) };
  return {
    api: {
      useUtils: () => ({}),
      memos: {
        email: mutation,
        discardUpload: mutation,
        confirmUpload: mutation,
        deleteDraft: mutation,
        turnInto: mutation,
        byId: {
          useQuery: ({ id }: { id: string }) => ({
            data: {
              status: "ready",
              createdAt: "2026-01-01T00:00:00Z",
              durationMs: id === "railway" ? 72000 : 203000,
              audioContentType: "audio/webm",
              actions: [],
              tags: [],
            },
          }),
        },
        playbackUrl: {
          useQuery: ({ id }: { id: string }) => ({ data: { url: "/" + id } }),
        },
      },
    },
  };
});

it("keeps the header and player totals in sync as each memo loads", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  function open(id: string) {
    flushSync(() => root.render(createElement(MemoDetail, { id })));
  }
  function reportDuration(seconds: number) {
    const audio = container.querySelector("audio")!;
    Object.defineProperty(audio, "duration", {
      configurable: true,
      value: seconds,
    });
    flushSync(() => audio.dispatchEvent(new Event("durationchange")));
  }
  function expectTotal(label: string) {
    expect(container.querySelector(".playback-time")?.textContent).toBe(
      "0:00 / " + label,
    );
    expect(
      container.querySelector(".detail-head .meta")?.textContent,
    ).toContain("Length " + label);
  }
  try {
    open("railway");
    reportDuration(Infinity);
    expectTotal("1:12");
    reportDuration(71.95);
    expectTotal("1:11");
    open("rooftop");
    expectTotal("3:23");
    reportDuration(202.99);
    expectTotal("3:22");
  } finally {
    root.unmount();
  }
});
