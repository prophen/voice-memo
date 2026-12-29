import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({
  auth: vi.fn(),
  session: vi.fn(),
  provider: vi.fn(),
  storage: vi.fn(),
}));
let db: DatabaseSync;
vi.mock("~/server/db", () => ({
  query: async (sql: string, args: SQLInputValue[] = []) =>
    db.prepare(sql).all(...args),
}));
vi.mock("~/server/services/auth", () => ({ authAction: fake.auth }));
vi.mock("~/lib/session", () => ({
  SESSION_COOKIE: "memo_account",
  getSession: fake.session,
  readSessionCookie: (c: string | null) => c?.split("=")[1],
  sessionCookie: () => "",
}));
vi.mock("~/server/openai", () => ({
  getOpenAI: fake.provider,
  transcribe: fake.provider,
  enrich: fake.provider,
  transform: fake.provider,
}));
vi.mock("~/server/harakumo", () => ({ getHarakumo: fake.storage }));
import { appRouter } from "~/server/api/root";
import { serveMobile } from "~/server/http/mobile";
import { routeUser } from "~/server/route-auth";
import {
  cloudRestricted,
  recordMinorAgeBand,
} from "~/server/services/age-access";
import { processMemo } from "~/server/services/memos";
import { sharedMemo } from "~/server/services/shares";
import { reserveModelOperation } from "~/server/services/model-usage";
const alice = { id: "alice", email: "alice@example.invalid", verified: true };
const bob = { id: "bob", email: "bob@example.invalid", verified: true };
const memoId = "ac8e387f-fb89-4a4e-94e0-12c53658c953";
const cookie = new Headers({ cookie: "memo_account=alice.test.token" });
function req(
  path: string,
  method = "GET",
  body?: unknown,
  token = "alice.test.token",
) {
  return new Request(`https://example.invalid/api/mobile/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE account_deletions(owner_id TEXT PRIMARY KEY)");
  db.exec(readFileSync("migrations/016_age_access.sql", "utf8"));
  db.exec(
    "CREATE TABLE memos (id TEXT, owner_id TEXT, status TEXT, share_token TEXT, title TEXT, summary TEXT, transcript TEXT, pull_quote TEXT)",
  );
  db.prepare("INSERT INTO memos VALUES(?,?,?,?,?,?,?,?)").run(
    memoId,
    "alice",
    "ready",
    "sample-link",
    "Synthetic",
    "Summary",
    "Fictional audio",
    null,
  );
  fake.session.mockImplementation((token: string) =>
    token === "alice.test.token"
      ? alice
      : token === "bob.test.token"
        ? bob
        : null,
  );
  fake.auth.mockResolvedValue({ token: "alice.test.token" });
});
afterEach(() => db.close());
it.each(["under13", "13-15", "16-17"] as const)(
  "restricts known %s across web and native before accessing providers",
  async (band) => {
    const saved = await serveMobile(req("/age-access", "POST", { band }));
    expect(saved.status).toBe(200);
    const api = appRouter.createCaller({ headers: cookie });
    expect(await api.auth.me()).toMatchObject({
      ...alice,
      cloudRestricted: true,
    });
    await expect(api.memos.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      api.memos.ask({ question: "fiction", timezone: "UTC", history: [] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      api.stories.state({ projectId: memoId } as never),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const [path, method, input] of [
      ["/memos", "GET", undefined],
      [
        "/memos/ask",
        "POST",
        { question: "fiction", timezone: "UTC", history: [] },
      ],
      ["/uploads", "POST", {}],
      ["/speech", "POST", { text: "fiction" }],
      ["/live", "POST", {}],
    ] as const) {
      expect((await serveMobile(req(path, method, input))).status).toBe(403);
    }
    expect(
      await routeUser(
        new Request("https://example.invalid/api/audio/" + memoId, {
          headers: cookie,
        }),
      ),
    ).toBeNull();
    await expect(processMemo(memoId, "alice")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(reserveModelOperation("alice")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await sharedMemo("sample-link")).toBeNull();
    expect(fake.provider).not.toHaveBeenCalled();
    expect(fake.storage).not.toHaveBeenCalled();
    expect(await cloudRestricted("bob")).toBe(false);
    expect(
      await appRouter
        .createCaller({
          headers: new Headers({ cookie: "memo_account=bob.test.token" }),
        })
        .auth.me(),
    ).toEqual(bob);
  },
);
it("binds the age signal to the authenticated account and refuses caller-supplied owner or adult override", async () => {
  expect(
    (
      await serveMobile(
        req("/age-access", "POST", { band: "13-15", owner: "bob" }),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await serveMobile(
        req("/age-access", "POST", { band: "13-15" }, "bad.test.token"),
      )
    ).status,
  ).toBe(401);
  expect(await cloudRestricted("alice")).toBe(false);
  await recordMinorAgeBand("alice", "13-15");
  expect(
    (await serveMobile(req("/age-access", "POST", { band: "adult" }))).status,
  ).toBe(400);
  await recordMinorAgeBand("alice", "16-17");
  expect(
    db
      .prepare("SELECT band FROM account_age_access WHERE owner_id='alice'")
      .get()?.band,
  ).toBe("13-15");
  expect(await cloudRestricted("bob")).toBe(false);
});
it("records an existing account's minor signal before returning its login and keeps deletion available", async () => {
  const login = await serveMobile(
    req("/login", "POST", {
      email: alice.email,
      password: "synthetic-password",
      ageBand: "16-17",
    }),
  );
  expect(await login.json()).toMatchObject({
    token: "alice.test.token",
    user: { cloudRestricted: true },
  });
  expect(fake.auth).toHaveBeenCalledExactlyOnceWith("login", {
    email: alice.email,
    password: "synthetic-password",
  });
  const restricted = await serveMobile(req("/age-access"));
  expect(await restricted.json()).toEqual({ restricted: true });
  const deletion = await serveMobile(
    req("/delete-account", "POST", { password: "synthetic-password" }),
  );
  expect(deletion.status).toBe(200);
  expect(await cloudRestricted("alice")).toBe(false);
  expect(fake.auth).toHaveBeenCalledWith("delete-account", {
    token: "alice.test.token",
    password: "synthetic-password",
  });
});

it("does not create an online account for an undeclared age or minor", async () => {
  for (const cloudAge of [undefined, "under13", "13-15", "16-17"]) {
    expect(
      (
        await serveMobile(
          req("/signup", "POST", {
            email: alice.email,
            password: "synthetic-password",
            cloudAge,
          }),
        )
      ).status,
    ).toBe(400);
  }
  expect(fake.auth).not.toHaveBeenCalled();
  const caller = appRouter.createCaller({ headers: new Headers() });
  await expect(
    caller.auth.submit({
      action: "signup",
      email: alice.email,
      password: "synthetic-password",
      cloudAge: "13-15",
    } as never),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(fake.auth).not.toHaveBeenCalled();
  expect(
    (
      await serveMobile(
        req("/signup", "POST", {
          email: alice.email,
          password: "synthetic-password",
          cloudAge: "adult",
        }),
      )
    ).status,
  ).toBe(200);
  expect(fake.auth).toHaveBeenCalledExactlyOnceWith("signup", {
    email: alice.email,
    password: "synthetic-password",
  });
});
it("retains a known restriction if identity deletion fails", async () => {
  await recordMinorAgeBand("alice", "13-15");
  fake.auth.mockImplementation((action: string) => {
    if (action === "delete-account") throw new Error("Synthetic outage");
    return { token: "alice.test.token" };
  });
  expect(
    (
      await serveMobile(
        req("/delete-account", "POST", { password: "synthetic-password" }),
      )
    ).status,
  ).toBe(502);
  expect(await cloudRestricted("alice")).toBe(true);
});
it("records a web self-declared minor only on a verified existing identity, without sending age to auth", async () => {
  const api = appRouter.createCaller({
    headers: new Headers(),
    responseHeaders: new Headers(),
  });
  await api.auth.submit({
    action: "login",
    email: alice.email,
    password: "synthetic-password",
    ageBand: "16-17",
  });
  expect(await cloudRestricted("alice")).toBe(true);
  expect(fake.auth).toHaveBeenCalledExactlyOnceWith("login", {
    action: "login",
    email: alice.email,
    password: "synthetic-password",
  });
});
