import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  session: vi.fn(),
  live: vi.fn(),
}));
vi.mock("~/server/openai", () => ({
  models: { text: "synthetic" },
  getOpenAI: () => ({
    live: { create: mocks.live },
  }),
}));
// These pre-existing fixtures model accounts without an age restriction. Keep
// their ordered query assertions; the age-access suite exercises the real policy.
vi.mock("~/server/db", () => ({
  query: (sql: string, params?: unknown[]) =>
    sql === "SELECT band FROM account_age_access WHERE owner_id=?"
      ? Promise.resolve([])
      : params === undefined
        ? (mocks.query(sql) as Promise<unknown[]>)
        : (mocks.query(sql, params) as Promise<unknown[]>),
}));
vi.mock("~/server/services/auth", () => ({ authAction: vi.fn() }));
vi.mock("~/lib/session", () => ({
  SESSION_COOKIE: "memo_account",
  getSession: mocks.session,
  readSessionCookie: (cookie: string | null) => cookie?.split("=")[1],
  sessionCookie: () => "",
}));
import { serveMobile } from "~/server/http/mobile";
import { pipInstructions, serveLive } from "~/server/http/live";
const user = { id: "alice", email: "alice@example.com", verified: true };
function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://example.com/api/mobile/v1/live", {
    method: "POST",
    headers: {
      authorization: "Bearer valid.test.token",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(user);
  mocks.query.mockResolvedValue([]);
});
const offer = { sdp: "v=0 synthetic offer with audio", voice: "cedar" };
it("requires a verified native session before exchanging an offer", async () => {
  for (const [headers, status] of [
    [{ authorization: "", cookie: "memo_account=valid.test.token" }, 401],
    [{ origin: "https://example.com" }, 403],
    [{ "sec-fetch-site": "same-origin" }, 403],
  ] as const) {
    expect((await serveMobile(request(offer, headers))).status).toBe(status);
  }
  mocks.session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...user, verified: false });
  expect((await serveMobile(request(offer))).status).toBe(401);
  expect((await serveMobile(request(offer))).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.live).not.toHaveBeenCalled();
});
it("rejects invalid offers and session overrides before reserving usage", async () => {
  for (const invalid of [
    { sdp: "v=0" },
    { sdp: "x".repeat(30) },
    { sdp: "v=0" + "x".repeat(60000) },
    { sdp: "v=0" + "é".repeat(33000) },
    { ...offer, voice: "unknown" },
    { ...offer, instructions: "override" },
    { ...offer, model: "override" },
  ]) {
    expect((await serveMobile(request(invalid))).status).toBe(400);
  }
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.live).not.toHaveBeenCalled();
});
it("uses server settings and returns only the session ID and SDP answer", async () => {
  mocks.query.mockResolvedValueOnce([{ operations: 1 }]);
  mocks.live.mockResolvedValueOnce({
    session: { id: "synthetic", secret: "private" },
    transport: { sdp: "answer", key: "private" },
  });
  const req = request(offer, {
    cookie: "memo_account=other.test.token",
  });
  const response = await serveMobile(req);
  expect(mocks.session).toHaveBeenCalledWith("valid.test.token");
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("INSERT INTO model_usage"),
    ["alice"],
  );
  expect(mocks.live).toHaveBeenCalledWith(
    {
      session: {
        model: "gpt-live-1.1",
        instructions: pipInstructions,
        store: false,
        delegation: { type: "client" },
        audio: { output: { voice: "cedar" } },
      },
      transport: { type: "webrtc", sdp: offer.sdp },
    },
    { signal: req.signal },
  );
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({
    session: { id: "synthetic" },
    transport: { sdp: "answer" },
  });
});
it("honors daily usage and sanitizes upstream errors", async () => {
  expect((await serveMobile(request(offer))).status).toBe(429);
  expect(mocks.live).not.toHaveBeenCalled();
  mocks.query.mockResolvedValueOnce([{ operations: 1 }]);
  mocks.live.mockRejectedValueOnce(new Error("private upstream error"));
  const response = await serveMobile(request(offer));
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("private");
});
it("shares the six-start window with web without limiting other owners", async () => {
  mocks.session.mockResolvedValue({ ...user, id: "shared" });
  mocks.query.mockResolvedValue([{ operations: 1 }]);
  mocks.live.mockResolvedValue({
    session: { id: "synthetic" },
    transport: { sdp: "answer" },
  });
  const web = new Request("https://example.com/api/live", {
    method: "POST",
    headers: { cookie: "memo_account=valid.test.token", "x-voice-memo": "1" },
    body: JSON.stringify(offer),
  });
  expect((await serveLive(web)).status).toBe(201);
  for (let i = 0; i < 5; i++) {
    expect((await serveMobile(request(offer))).status).toBe(201);
  }
  expect((await serveMobile(request(offer))).status).toBe(429);
  expect(mocks.query).toHaveBeenCalledTimes(6);
  expect(mocks.live).toHaveBeenCalledTimes(6);
  mocks.session.mockResolvedValue({ ...user, id: "another" });
  expect((await serveMobile(request(offer))).status).toBe(201);
});
