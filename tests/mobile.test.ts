import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  auth: vi.fn(),
  session: vi.fn(),
}));
vi.mock("~/server/db", () => ({ query: mocks.query }));
vi.mock("~/server/services/auth", () => ({ authAction: mocks.auth }));
vi.mock("~/lib/session", () => ({
  SESSION_COOKIE: "memo_account",
  getSession: mocks.session,
  readSessionCookie: (cookie: string | null) => cookie?.split("=")[1],
  sessionCookie: () => "",
}));
import { serveMobile } from "~/server/http/mobile";
const user = { id: "alice", email: "alice@example.com", verified: true };
function request(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(`https://example.com/api/mobile/v1${path}`, {
    method,
    headers: {
      authorization: "Bearer valid.test.token",
      "content-type": "application/json",
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(user);
  mocks.query.mockResolvedValue([]);
});
it("returns a verified native session without setting browser cookies", async () => {
  mocks.auth.mockResolvedValue({ token: "valid.test.token" });
  const response = await serveMobile(
    request("/login", "POST", {
      email: "Alice@example.com",
      password: "password123",
    }),
  );
  expect(await response.json()).toEqual({ token: "valid.test.token", user });
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");
});
it("rejects browser callers and never exposes tokens through CORS", async () => {
  const response = await serveMobile(
    request("/login", "POST", {}, { origin: "https://evil.example" }),
  );
  expect(response.status).toBe(403);
  expect(mocks.auth).not.toHaveBeenCalled();
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
});
it("never falls back to a browser cookie", async () => {
  const response = await serveMobile(
    request("/memos", "GET", undefined, {
      authorization: "",
      cookie: "memo_account=valid.test.token",
    }),
  );
  expect(response.status).toBe(401);
  expect(mocks.query).not.toHaveBeenCalled();
});
it("verifies revocation and email status on private requests", async () => {
  mocks.session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...user, verified: false });
  expect((await serveMobile(request("/memos"))).status).toBe(401);
  expect((await serveMobile(request("/memos"))).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
});
it("scopes native library and memo reads to the token owner", async () => {
  const response = await serveMobile(request("/memos"));
  expect(await response.json()).toEqual({ memos: [], hasMore: false });
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("owner_id = ?"),
    ["alice", 51, 0],
  );
  expect(
    (await serveMobile(request("/memos/ac8e387f-fb89-4a4e-94e0-12c53658c953")))
      .status,
  ).toBe(404);
});
it("validates pagination and bounded upload metadata", async () => {
  expect((await serveMobile(request("/memos?offset=-1"))).status).toBe(400);
  expect(
    (await serveMobile(request("/uploads", "POST", { size: 999999999 })))
      .status,
  ).toBe(400);
  expect(
    (
      await serveMobile(
        request("/login", "POST", { padding: "x".repeat(9000) }),
      )
    ).status,
  ).toBe(400);
});
it("does not disclose a token for unverified login", async () => {
  mocks.auth.mockResolvedValue({ token: "valid.test.token" });
  mocks.session.mockResolvedValue({ ...user, verified: false });
  const response = await serveMobile(
    request("/login", "POST", { email: user.email, password: "password123" }),
  );
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain("valid.test.token");
});
it("revokes the native token on logout", async () => {
  mocks.auth.mockResolvedValue({});
  expect((await serveMobile(request("/logout", "POST"))).status).toBe(200);
  expect(mocks.auth).toHaveBeenCalledWith("logout", {
    token: "valid.test.token",
    everywhere: true,
  });
});

it("discards unfinished native uploads through owner-scoped cancellation markers", async () => {
  const id = "ac8e387f-fb89-4a4e-94e0-12c53658c953";
  const response = await serveMobile(request(`/memos/${id}/discard`, "POST"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("INSERT OR IGNORE INTO cancelled_user_uploads"),
    [id, "alice", id, "alice"],
  );
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("status IN ('uploading','error') AND transcript IS NULL RETURNING"),
    [id, "alice"],
  );
});
it("rejects invalid, browser and expired-session discard requests before mutation", async () => {
  const path = "/memos/ac8e387f-fb89-4a4e-94e0-12c53658c953/discard";
  expect((await serveMobile(request("/memos/invalid/discard", "POST"))).status).toBe(400);
  expect((await serveMobile(request(path, "POST", undefined, { origin: "https://example.com" }))).status).toBe(403);
  expect((await serveMobile(request(path, "GET"))).status).toBe(404);
  mocks.session.mockResolvedValueOnce(null);
  expect((await serveMobile(request(path, "POST"))).status).toBe(401);
  expect(mocks.query).not.toHaveBeenCalled();
});
