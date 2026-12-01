import { beforeEach, expect, it, vi } from "vitest";
vi.mock("~/server/services/model-usage", () => ({ reserveModelOperation: vi.fn() }));
const mocks = vi.hoisted(() => ({ user: vi.fn(), speech: vi.fn() }));
vi.mock("~/server/route-auth", async (original) => ({ ...await original<object>(), routeUser: mocks.user }));
vi.mock("~/server/openai", () => ({ getOpenAI: () => ({ audio: { speech: { create: mocks.speech } } }), transcribe: vi.fn() }));
import { serveVoice } from "../src/server/http/voice";
function request(body: unknown) {
  return new Request("https://memo.test/api/voice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: crypto.randomUUID() });
  mocks.speech.mockResolvedValue({ body: "mp3" });
});
it("speaks answers in Pip's chosen voice", async () => {
  expect((await serveVoice(request({ text: "Hello", voice: "cedar" }))).status).toBe(200);
  expect(mocks.speech.mock.calls[0]?.[0]).toMatchObject({ voice: "cedar", input: "Hello" });
});
it("defaults to Marin and rejects voices Pip doesn't offer", async () => {
  await serveVoice(request({ text: "Hello" }));
  expect(mocks.speech.mock.calls[0]?.[0]).toMatchObject({ voice: "marin" });
  expect((await serveVoice(request({ text: "Hello", voice: "gleam" }))).status).toBe(400);
  expect(mocks.speech).toHaveBeenCalledTimes(1);
});
