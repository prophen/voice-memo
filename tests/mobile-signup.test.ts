import { TRPCError } from "@trpc/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "~/app/api/mobile/v1/[...path]/route";

const fake = vi.hoisted(() => ({
  auth: vi.fn(),
  session: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("~/server/db", () => ({ query: async () => [] }));
vi.mock("~/server/services/auth", () => ({ authAction: fake.auth }));
vi.mock("~/lib/session", () => ({ getSession: fake.session }));

const email = "person@example.invalid";
const password = " synthetic password ";
const code = "012345";
const resetRoutes = [
  { action: "forgot-password", input: { email } },
  { action: "reset-password", input: { email, code, password } },
];
const routes = [
  ...resetRoutes,
  { action: "signup", input: { email, password } },
  { action: "verify-email", input: { email, code } },
  { action: "send-verification", input: { email } },
];
function submit(
  action: string,
  input: unknown,
  headers: Record<string, string> = {},
) {
  return POST(
    new Request(`https://example.invalid/api/mobile/v1/${action}`, {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        ...headers,
      },
      body:
        typeof input === "string"
          ? input
          : JSON.stringify(
              action === "signup" && input && typeof input === "object"
                ? { ...input, cloudAge: "adult" }
                : input,
            ),
    }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fake.fetch);
  fake.auth.mockResolvedValue({ token: "synthetic.test.token" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(fake.fetch).not.toHaveBeenCalled();
});

it.each(routes)(
  "normalizes $action without issuing a session",
  async ({ action, input }) => {
    const response = await submit(action, {
      ...input,
      email: " Person@Example.invalid ",
    });
    expect(fake.auth).toHaveBeenCalledExactlyOnceWith(action, input);
    expect(fake.session).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
  },
);

it.each([
  ["signup", { email, password: "short" }],
  ["signup", { email, password: "x".repeat(257) }],
  ["signup", { email, password, action: "login" }],
  ["signup", "{"],
  ["signup", " ".repeat(8192) + JSON.stringify({ email, password })],
  ["verify-email", { email, code: 123456 }],
  ["verify-email", { email, code: "12345" }],
  ["verify-email", { email, code: "12345a" }],
  ["forgot-password", { email: "bad" }],
  ["forgot-password", { email, password }],
  ["reset-password", { email, code, password: "short" }],
  ["reset-password", { email, code, password: "x".repeat(257) }],
  ["reset-password", { email, password, code: 123456 }],
  ["reset-password", { email, password, code: "12345a" }],
  ["reset-password", { email, password, code: "12345" }],
  ["reset-password", { email, password, code, action: "login" }],
  ["send-verification", { email: "bad" }],
  ["send-verification", { email, password }],
] as const)(
  "rejects malformed or extra fields for %s",
  async (action, input) => {
    expect((await submit(action, input)).status).toBe(400);
    expect(fake.auth).not.toHaveBeenCalled();
  },
);

it.each(routes)(
  "requires native JSON POSTs without query parameters for $action",
  async ({ action: path, input }) => {
    expect(
      (await submit(path, input, { origin: "https://example.invalid" })).status,
    ).toBe(403);
    expect(
      (await submit(path, input, { "sec-fetch-site": "same-origin" })).status,
    ).toBe(403);
    expect(
      (await submit(path, input, { "content-type": "application/jsonp" }))
        .status,
    ).toBe(400);
    expect((await submit(path + "?extra=1", input)).status).toBe(400);
    expect(
      (await GET(new Request(`https://example.invalid/api/mobile/v1/${path}`)))
        .status,
    ).toBe(405);
    expect(fake.auth).not.toHaveBeenCalled();
  },
);

it.each([
  ["forgot-password", { email }, "BAD_REQUEST"],
  ["forgot-password", { email }, "NOT_FOUND"],
  ["signup", { email, password }, "BAD_REQUEST"],
  ["signup", { email, password }, "CONFLICT"],
  ["send-verification", { email }, "NOT_FOUND"],
] as const)(
  "does not disclose account existence on %s",
  async (action, input, reason) => {
    fake.auth.mockRejectedValueOnce(
      new TRPCError({ code: reason, message: email }),
    );
    const response = await submit(action, input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  },
);

it.each(["BAD_REQUEST", "NOT_FOUND", "CONFLICT"] as const)(
  "rejects invalid or expired resets without revealing account state (%s)",
  async (reason) => {
    fake.auth.mockRejectedValueOnce(
      new TRPCError({ code: reason, message: email + password + code }),
    );
    const response = await submit("reset-password", { email, password, code });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Check your reset code or request a new one.",
    });
    expect(fake.auth).toHaveBeenCalledTimes(1);
    expect(fake.session).not.toHaveBeenCalled();
  },
);

it("rejects expired codes without exposing service details", async () => {
  fake.auth.mockRejectedValueOnce(
    new TRPCError({ code: "BAD_REQUEST", message: code }),
  );
  const response = await submit("verify-email", { email, code });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: "Check your verification code or request a new one.",
  });
  expect(fake.session).not.toHaveBeenCalled();
});

it.each(routes)(
  "preserves $action throttling without retrying",
  async ({ action, input }) => {
    fake.auth.mockRejectedValueOnce(
      new TRPCError({ code: "TOO_MANY_REQUESTS", message: email }),
    );
    const response = await submit(action, input);
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: "Too many attempts. Please wait before trying again.",
    });
    expect(fake.auth).toHaveBeenCalledTimes(1);
  },
);

it.each(routes)(
  "does not turn outages into $action success or echo sensitive details",
  async ({ action, input }) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    fake.auth.mockRejectedValueOnce(
      new TRPCError({ code: "BAD_GATEWAY", message: password }),
    );
    const response = await submit(action, input);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(password);
    expect(logged).not.toHaveBeenCalled();
  },
);

it.each([
  { action: "verify-email", input: { email, code } },
  { action: "reset-password", input: { email, code, password } },
])(
  "still requires a verified login after $action",
  async ({ action, input }) => {
    await submit(action, input);
    const user = { id: "test", email, verified: true };
    fake.session
      .mockResolvedValueOnce({ ...user, verified: false })
      .mockResolvedValueOnce(user);
    const denied = await submit("login", { email, password });
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain("synthetic.test.token");
    const allowed = await submit("login", { email, password });
    expect(await allowed.json()).toEqual({
      token: "synthetic.test.token",
      user,
    });
  },
);
