import { beforeEach, expect, it, vi } from "vitest";
const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("~/server/openai", () => ({
  models: { text: "test" },
  getOpenAI: () => ({ chat: { completions: { create } } }),
}));
import { correctSpelling } from "../src/server/services/spelling";
beforeEach(() => vi.resetAllMocks());
it("returns complete spelling suggestions", async () => {
  create.mockResolvedValue({
    choices: [
      {
        finish_reason: "stop",
        message: { content: JSON.stringify({ text: "Hello\nworld" }) },
      },
    ],
  });
  await expect(correctSpelling("Helo\nworld")).resolves.toEqual({
    text: "Hello\nworld",
  });
});
it.each([
  { finish_reason: "length", message: { content: '{"text":"Incomplete"}' } },
  { finish_reason: "stop", message: { content: '{"text":"  "}' } },
  { finish_reason: "stop", message: { content: "invalid" } },
])("rejects truncated or invalid model output", async (choice) => {
  create.mockResolvedValue({ choices: [choice] });
  await expect(correctSpelling("Helo world")).rejects.toThrow();
});
