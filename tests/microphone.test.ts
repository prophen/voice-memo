// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { microphoneError, openMicrophone } from "../src/lib/microphone";
const getUserMedia = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  getUserMedia.mockReset();
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
});
afterEach(() => vi.useRealTimers());
it.each([
  ["NotAllowedError", "denied"],
  ["NotFoundError", "No microphone"],
  ["NotReadableError", "in use"],
])("explains %s and permits a fresh attempt", async (name, message) => {
  getUserMedia.mockRejectedValueOnce(new DOMException("", name));
  await openMicrophone(new AbortController().signal).catch((error: unknown) => {
    expect(microphoneError(error)).toContain(message);
  });
  const media = { getTracks: () => [] };
  getUserMedia.mockResolvedValueOnce(media);
  await expect(openMicrophone(new AbortController().signal)).resolves.toBe(
    media,
  );
});
it("times out ignored permissions and releases a microphone granted late", async () => {
  let grant!: (stream: unknown) => void;
  getUserMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  const result = openMicrophone(new AbortController().signal).catch(
    (error: unknown) => microphoneError(error),
  );
  await vi.advanceTimersByTimeAsync(12000);
  expect(await result).toContain("did not respond");
  const stop = vi.fn();
  grant({ getTracks: () => [{ stop }] });
  await Promise.resolve();
  expect(stop).toHaveBeenCalledOnce();
});
it("cancels on unmount and stops a subsequently granted stream", async () => {
  let grant!: (stream: unknown) => void;
  getUserMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  const controller = new AbortController();
  const result = openMicrophone(controller.signal).catch((error: unknown) =>
    microphoneError(error),
  );
  controller.abort();
  expect(await result).toContain("cancelled");
  const stop = vi.fn();
  grant({ getTracks: () => [{ stop }] });
  await Promise.resolve();
  expect(stop).toHaveBeenCalledOnce();
});
