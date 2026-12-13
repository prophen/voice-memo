import { expect, it, vi } from "vitest";
import { paintScene } from "~/server/services/story-images";
const images = vi.hoisted(() => ({ generate: vi.fn(), edit: vi.fn() }));
vi.mock("~/server/openai", () => ({ getOpenAI: () => ({ images }) }));
it("sends no references for generic art and only selected JPEGs for editing", async () => {
  const result = { data: [{ b64_json: "AQID" }] };
  images.generate.mockResolvedValueOnce(result);
  images.edit.mockResolvedValueOnce(result);
  const generic = await paintScene("Market", "portrait", []);
  expect(generic.bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(images.edit).not.toHaveBeenCalled();
  await paintScene("Market", "landscape", [new Uint8Array([42])]);
  expect(images.edit).toHaveBeenCalledTimes(1);
  const args = images.edit.mock.calls[0]?.[0] as { image: File[] };
  expect(args.image.length).toBe(1);
  expect(new Uint8Array(await args.image[0]!.arrayBuffer())).toEqual(
    new Uint8Array([42]),
  );
});
it("rejects remote URLs, provider refusal and too many references", async () => {
  images.generate
    .mockResolvedValueOnce({ data: [{ url: "https://example.org" }] })
    .mockRejectedValueOnce(new Error("refused"));
  await expect(paintScene("Test", "portrait", [])).rejects.toThrow("No usable");
  await expect(paintScene("Test", "portrait", [])).rejects.toThrow("refused");
  await expect(
    paintScene(
      "Test",
      "portrait",
      Array.from({ length: 6 }, () => new Uint8Array()),
    ),
  ).rejects.toThrow("five");
});
