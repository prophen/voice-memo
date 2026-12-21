import { expect, it } from "vitest";
import { audioDuration } from "~/server/services/audio-duration";

function wave(format: number, blockSize: number, blocks: number) {
  const dataBytes = blockSize * blocks;
  const wav = Buffer.alloc(48 + dataBytes);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(20, 16);
  wav.writeUInt16LE(format, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(format === 1 ? 8000 : 4014, 28);
  wav.writeUInt16LE(blockSize, 32);
  wav.writeUInt16LE(format === 1 ? 8 : 4, 34);
  wav.writeUInt16LE(2, 36);
  wav.writeUInt16LE(format === 1 ? 1 : 2041, 38);
  wav.write("data", 40);
  wav.writeUInt32LE(dataBytes, 44);
  return wav;
}

it("meters IMA ADPCM samples instead of compressed blocks", async () => {
  expect(await audioDuration(wave(0x11, 1024, 8))).toBe(2041);
});

it("allows a delayed browser stop but rejects materially oversized recordings", async () => {
  expect(await audioDuration(wave(1, 1, 900 * 8000 + 1600))).toBe(900000);
  await expect(audioDuration(wave(1, 1, 902 * 8000))).rejects.toThrow(
    "Invalid audio duration",
  );
});
