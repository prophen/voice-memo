import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appRouter } from "../src/server/api/root";
import { serveMobile } from "../src/server/http/mobile";
import { authAction } from "../src/server/services/auth";
const action = vi.fn();
beforeEach(() => {
  vi.stubEnv("HARAKUMO_AUTH_POOL_ID", "21");
  vi.stubEnv("HARAKUMO_API_KEY", "test-api-key");
  vi.stubEnv("HARAKUMO_AUTH_CLIENT_SECRET", "test-auth-secret");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubGlobal("fetch", action);
  action.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("keeps login tokens out of the response and in a secure cookie", async () => {
  action.mockResolvedValue({
    ok: true,
    json: async () => ({ token: "signed.account.token" }),
  });
  const responseHeaders = new Headers();
  const api = appRouter.createCaller({
    headers: new Headers(),
    responseHeaders,
  });
  expect(
    await api.auth.submit({
      action: "login",
      email: "person@example.com",
      password: "test-password",
    }),
  ).toEqual({ ok: true });
  expect(responseHeaders.get("set-cookie")).toContain(
    "memo_account=signed.account.token; HttpOnly; Path=/; SameSite=Lax",
  );
  expect(responseHeaders.get("set-cookie")).toContain("Secure");
  expect(action).toHaveBeenCalledWith(
    "https://harakumo.com/api/auth-pools/21",
    expect.objectContaining({
      cache: "no-store",
      headers: {
        authorization: "Bearer test-auth-secret",
        "content-type": "application/json",
      },
    }),
  );
});
it("does not expose provider errors or distinguish absent accounts on reset requests", async () => {
  action.mockResolvedValue({ ok: false, status: 404 });
  expect(
    await authAction("forgot-password", { email: "absent@example.com" }),
  ).toEqual({});
  action.mockResolvedValue({
    ok: false,
    status: 500,
    json: async () => ({ error: "secret details" }),
  });
  await expect(authAction("login", {})).rejects.toMatchObject({
    code: "BAD_GATEWAY",
  });
});
it.each([
  ["90", "90"],
  ["private details", null],
  [null, null],
])(
  "forwards only valid mobile verification retry times (%s)",
  async (retry, expected) => {
    action.mockResolvedValue(
      new Response("private details", {
        status: 429,
        headers: retry ? { "Retry-After": retry } : {},
      }),
    );
    const response = await serveMobile(
      new Request("https://example.invalid/api/mobile/v1/send-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "person@example.com" }),
      }),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe(expected);
    expect(await response.json()).toEqual({
      error: "Too many attempts. Please wait before trying again.",
    });
  },
);
it("rejects malformed provider tokens instead of setting cookies", async () => {
  action.mockResolvedValue({
    ok: true,
    json: async () => ({ token: "bad; injected=value" }),
  });
  const responseHeaders = new Headers();
  const api = appRouter.createCaller({
    headers: new Headers(),
    responseHeaders,
  });
  await expect(
    api.auth.submit({
      action: "login",
      email: "person@example.com",
      password: "test-password",
    }),
  ).rejects.toThrow();
  expect(responseHeaders.has("set-cookie")).toBe(false);
});
it("revokes tokens before clearing the session on sign out", async () => {
  action.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  const responseHeaders = new Headers();
  const api = appRouter.createCaller({
    headers: new Headers({ cookie: "memo_account=signed.account.token" }),
    responseHeaders,
  });
  await api.auth.logout();
  expect(action).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      body: JSON.stringify({
        token: "signed.account.token",
        everywhere: true,
        action: "logout",
      }),
    }),
  );
  expect(responseHeaders.get("set-cookie")).toContain("Max-Age=0");
});

it("distinguishes bad credentials from a service authorization failure", async () => {
  action.mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({ code: "invalid_credentials" }),
  });
  await expect(authAction("login", {})).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message:
      "The email or password was not recognized. Check your saved password, or use Reset password.",
  });
  action.mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({ code: "scope_missing", error: "private details" }),
  });
  await expect(authAction("login", {})).rejects.toMatchObject({
    code: "BAD_GATEWAY",
    message: "Sign-in is temporarily unavailable. Please try again shortly.",
  });
});

it.each([
  [
    "the network fails",
    () => action.mockRejectedValue(new Error("unavailable")),
  ],
  [
    "the service errors",
    () =>
      action.mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({}),
      }),
  ],
  [
    "the service is rate limited",
    () =>
      action.mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({}),
      }),
  ],
])(
  "keeps the session and reports an error when revocation fails because %s",
  async (_, fail) => {
    fail();
    const responseHeaders = new Headers();
    const api = appRouter.createCaller({
      headers: new Headers({ cookie: "memo_account=signed.account.token" }),
      responseHeaders,
    });
    await expect(api.auth.logout()).rejects.toBeTruthy();
    expect(responseHeaders.get("set-cookie")).toBeNull();
  },
);

it("finishes signing out when the token was already invalid", async () => {
  action.mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({ code: "invalid_token" }),
  });
  const responseHeaders = new Headers();
  const api = appRouter.createCaller({
    headers: new Headers({ cookie: "memo_account=expired.account.token" }),
    responseHeaders,
  });
  expect(await api.auth.logout()).toEqual({ ok: true });
  expect(responseHeaders.get("set-cookie")).toContain("Max-Age=0");
});
