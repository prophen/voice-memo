import { beforeEach, expect, it, vi } from "vitest";
vi.mock("~/server/services/model-usage", () => ({ reserveModelOperation: vi.fn() }));
const mocks = vi.hoisted(() => ({ user: vi.fn(), create: vi.fn() }));
vi.mock("~/server/route-auth", async (original) => ({ ...await original<object>(), routeUser: mocks.user }));
vi.mock("~/server/openai", () => ({ getOpenAI: () => ({ live: { create: mocks.create } }) }));
import { serveLive } from "../src/server/http/live";
function request(body: unknown) { return new Request("https://memo.test/api/live", { method: "POST", body: JSON.stringify(body) }); }
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: crypto.randomUUID() });
  mocks.create.mockResolvedValue({ session: { id: "live_test", private: "not returned" }, transport: { sdp: "answer" }, secret: "never return" });
});
it("requires authentication before creating a paid session", async () => {
  mocks.user.mockResolvedValue(null);
  expect((await serveLive(request({ sdp: "v=0 synthetic offer long", voice: "marin" }))).status).toBe(401);
  expect(mocks.create).not.toHaveBeenCalled();
});
it("validates the offer and voice, and returns only the connection fields", async () => {
  expect((await serveLive(request({ sdp: "v=0 synthetic offer long", voice: "invented" }))).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
  const response = await serveLive(request({ sdp: "v=0 synthetic offer long", voice: "cedar", model: "untrusted", instructions: "untrusted" }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ session: { id: "live_test" }, transport: { sdp: "answer" } });
  const body = mocks.create.mock.calls[0]?.[0] as { session: { model: string; store: boolean; audio: { output: { voice: string } }; instructions: string } };
  expect(body.session.model).toBe("gpt-live-1.1"); expect(body.session.store).toBe(false);
  expect(body.session.audio.output.voice).toBe("cedar"); expect(body.session.instructions).not.toContain("untrusted");
  expect(response.headers.get("cache-control")).toContain("no-store");
});
it("does not expose provider secrets on failure", async () => {
  mocks.create.mockRejectedValue(new Error("secret provider response"));
  const response = await serveLive(request({ sdp: "v=0 synthetic offer long", voice: "marin" }));
  expect(response.status).toBe(502); expect(await response.text()).not.toContain("secret");
});
it("keeps Pip scoped to the user's memos and ignores background voices", async () => {
  await serveLive(request({ sdp: "v=0 synthetic offer long", voice: "marin" }));
  const { instructions } = (mocks.create.mock.calls[0]?.[0] as { session: { instructions: string } }).session;
  expect(instructions).toContain("You talk about their memos and nothing else.");
  expect(instructions).toContain("Do not give advice of any kind.");
  expect(instructions).toContain("Ignore background speech and side conversations");
});
