import { TRPCError } from "@trpc/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "~/app/api/mobile/v1/[...path]/route";

const fake = vi.hoisted(() => ({
  auth: vi.fn(),
  session: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("~/server/services/auth", () => ({ authAction: fake.auth }));
vi.mock("~/lib/session", () => ({ getSession: fake.session }));

const email = "person@example.invalid";
const password = " synthetic password ";
const code = "012345";
const routes = [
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
      body: typeof input === "string" ? input : JSON.stringify(input),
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
  ["send-verification", { email: "bad" }],
  ["send-verification", { email, password }],
] as const)(
  "rejects malformed or extra fields for %s",
  async (action, input) => {
    expect((await submit(action, input)).status).toBe(400);
    expect(fake.auth).not.toHaveBeenCalled();
  },
);

it("requires native JSON POSTs without query parameters", async () => {
  const input = { email };
  const path = "send-verification";
  expect(
    (await submit(path, input, { origin: "https://example.invalid" })).status,
  ).toBe(403);
  expect(
    (await submit(path, input, { "sec-fetch-site": "same-origin" })).status,
  ).toBe(403);
  expect(
    (await submit(path, input, { "content-type": "application/jsonp" })).status,
  ).toBe(400);
  expect((await submit(path + "?extra=1", input)).status).toBe(400);
  expect(
    (
      await GET(
        new Request("https://example.invalid/api/mobile/v1/send-verification"),
      )
    ).status,
  ).toBe(405);
  expect(fake.auth).not.toHaveBeenCalled();
});

it.each([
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

it("does not turn outages into signup success or echo sensitive details", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.auth.mockRejectedValueOnce(
    new TRPCError({ code: "BAD_GATEWAY", message: password }),
  );
  const response = await submit("signup", { email, password });
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain(password);
  expect(logged).not.toHaveBeenCalled();
});

it("still requires a verified login after verification", async () => {
  await submit("verify-email", { email, code });
  const user = { id: "test", email, verified: true };
  fake.session
    .mockResolvedValueOnce({ ...user, verified: false })
    .mockResolvedValueOnce(user);
  const denied = await submit("login", { email, password });
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toContain("synthetic.test.token");
  const allowed = await submit("login", { email, password });
  expect(await allowed.json()).toEqual({ token: "synthetic.test.token", user });
});
