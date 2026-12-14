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

it("keeps character sheet views grouped by person and separates cartoon from painted prompts", async () => {
  images.edit.mockResolvedValueOnce({ data: [{ b64_json: "AQID" }] });
  await paintScene(
    "At the window",
    "portrait",
    [1, 2, 3].map((n) => new Uint8Array([n])),
    "2",
    "cartoon",
    [2, 1],
  );
  const { image, prompt } = images.edit.mock.calls.at(-1)![0] as {
    image: File[];
    prompt: string;
  };
  expect(prompt).toContain("ONE character");
  expect(prompt).toContain("four heads tall");
  expect(prompt).toContain("single edge-to-edge scene");
  expect(prompt).toContain("[2,1]");
  expect(prompt).not.toContain("gouache");
  expect(
    await Promise.all(
      image.map(async (f) => new Uint8Array(await f.arrayBuffer())[0]),
    ),
  ).toEqual([1, 2, 3]);
  images.generate.mockResolvedValueOnce({ data: [{ b64_json: "AQID" }] });
  await paintScene("At the window", "portrait", []);
  expect(
    (images.generate.mock.calls.at(-1)![0] as { prompt: string }).prompt,
  ).toContain("gouache");
});

it.each([undefined, "cartoon"] as const)(
  "preserves explicit scene details alongside the shared visual guidance (%s)",
  async (style) => {
    const description = "A thumb traces a line on the rainy window.";
    images.generate.mockResolvedValueOnce({ data: [{ b64_json: "AQID" }] });
    await paintScene(description, "portrait", [], "2", style);
    const { prompt } = images.generate.mock.calls.at(-1)![0] as {
      prompt: string;
    };
    expect(prompt).toContain("Keep imagery explicitly present");
    expect(prompt).toContain("avoid stock shorthand");
    expect(prompt).toContain("all four edges");
    expect(prompt).toContain("to the bottom edge");
    expect(prompt).toContain("No blank strips");
    expect(prompt).not.toMatch(/lower quarter.*for captions/i);
    expect(prompt).toContain(JSON.stringify({ description }));
    expect(prompt).not.toContain("Alternate wide establishing views");
  },
);
