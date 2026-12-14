import { afterEach, expect, it, vi } from "vitest";
import { recordingDuration } from "~/lib/recording-duration";

const blob = new Blob(["capture"], { type: "audio/webm;codecs=opus" });
const decode = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  decode.mockReset();
});
function decoder() {
  vi.stubGlobal(
    "OfflineAudioContext",
    class {
      decodeAudioData = decode;
    },
  );
}

it("uses the decoded length when the WebM stop callback arrived late", async () => {
  decoder();
  decode.mockResolvedValue({ duration: 47.3675 });
  expect(await recordingDuration(blob, 47850)).toBe(47368);
});
it("keeps the recorder clock when decoding fails or returns partial audio", async () => {
  decoder();
  decode.mockRejectedValueOnce(Error("unsupported"));
  expect(await recordingDuration(blob, 47850)).toBe(47850);
  decode.mockResolvedValue({ duration: 23 });
  expect(await recordingDuration(blob, 47850)).toBe(47850);
});
it("skips decoding long or empty captures", async () => {
  decoder();
  expect(await recordingDuration(blob, 900000)).toBe(900000);
  expect(await recordingDuration(new Blob(), 400)).toBe(400);
  expect(decode).not.toHaveBeenCalled();
});
