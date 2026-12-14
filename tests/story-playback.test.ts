import { afterEach, expect, it, vi } from "vitest";
import { syncStoryPreview } from "~/components/story-preview";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("resyncs a late preview and advances scenes even when animation frames stall", () => {
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", () => 42);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const media = Object.assign(new EventTarget(), {
    paused: false,
    currentTime: 2,
  });
  const postMessage = vi.fn();
  const preview = Object.assign(new EventTarget(), {
    contentWindow: { postMessage } as unknown as Window,
  });
  const stop = syncStoryPreview(media, preview);
  expect(postMessage).toHaveBeenLastCalledWith(2, "*");
  media.currentTime = 6;
  preview.dispatchEvent(new Event("load"));
  expect(postMessage).toHaveBeenLastCalledWith(6, "*");
  media.currentTime = 11;
  media.dispatchEvent(new Event("timeupdate"));
  expect(postMessage).toHaveBeenLastCalledWith(11, "*");
  media.paused = true;
  media.dispatchEvent(new Event("pause"));
  expect(cancel).toHaveBeenLastCalledWith(42);
  media.currentTime = 20;
  media.dispatchEvent(new Event("seeked"));
  expect(postMessage).toHaveBeenLastCalledWith(20, "*");
  stop();
  postMessage.mockClear();
  preview.dispatchEvent(new Event("load"));
  media.dispatchEvent(new Event("play"));
  expect(postMessage).not.toHaveBeenCalled();
});
