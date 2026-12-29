import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  transcribe: vi.fn(),
  enrich: vi.fn(),
  transform: vi.fn(),
  speech: vi.fn(),
  deleteObject: vi.fn(),
  mail: vi.fn(),
  query: vi.fn(),
  auth: vi.fn(),
  session: vi.fn(),
  complete:
    vi.fn<(input: { messages: { content: string }[] }) => Promise<unknown>>(),
}));
vi.mock("~/server/openai", () => ({
  transcribe: mocks.transcribe,
  enrich: mocks.enrich,
  transform: mocks.transform,
  models: { text: "synthetic" },
  getOpenAI: () => ({
    audio: { speech: { create: mocks.speech } },
    chat: { completions: { create: mocks.complete } },
  }),
}));
vi.mock("~/server/harakumo", () => ({
  getHarakumo: () => ({
    mail: { send: mocks.mail },
    storage: { deleteObject: mocks.deleteObject },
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
vi.mock("~/server/services/auth", () => ({ authAction: mocks.auth }));
vi.mock("~/lib/session", () => ({
  SESSION_COOKIE: "memo_account",
  getSession: mocks.session,
  readSessionCookie: (cookie: string | null) => cookie?.split("=")[1],
  sessionCookie: () => "",
}));
import { serveMobile } from "~/server/http/mobile";
import * as storage from "~/server/services/storage";
import { DELETE, POST } from "~/app/api/mobile/v1/[...path]/route";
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
  mocks.complete.mockReset();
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
it.each([
  ["search=journal", ["%journal%"]],
  ["search=++", []],
  [
    "from=2026-03-02T08:00:00Z&to=2026-03-09T07:00:00Z",
    ["2026-03-02T08:00:00.000Z", "2026-03-09T07:00:00.000Z"],
  ],
] as const)("supports independent list filters: %s", async (params, values) => {
  expect((await serveMobile(request(`/memos?${params}`))).status).toBe(200);
  expect(mocks.query).toHaveBeenCalledWith(expect.any(String), [
    "alice",
    ...values,
    51,
    0,
  ]);
});
it("requires a verified session for the timeline", async () => {
  mocks.session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...user, verified: false });
  const read = () => serveMobile(request("/memos/timeline"));
  expect((await read()).status).toBe(401);
  expect((await read()).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
});
it("preserves the owner's timeline across a local week and retry boundary", async () => {
  const db = new DatabaseSync(":memory:");
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-03-09T07:10:00Z"));
  try {
    db.exec(readFileSync("migrations/001_initial.sql", "utf8"));
    db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
    mocks.query.mockImplementation((sql: string, values: SQLInputValue[]) =>
      db.prepare(sql).all(...values),
    );
    const insert = db.prepare(`INSERT INTO memos
      (id, owner_id, created_at, updated_at, status, audio_key)
      VALUES (?, ?, ?, ?, ?, 'private')`);
    // Los Angeles midnight after the spring DST change.
    const sunday = "2026-03-09T06:59:59.999Z";
    const monday = "2026-03-09T07:00:00.000Z";
    insert.run("active", "alice", monday, monday, "processing");
    insert.run("ready", "alice", monday, monday, "ready");
    insert.run("stale", "alice", sunday, sunday, "processing");
    insert.run("upload", "alice", sunday, sunday, "uploading");
    insert.run("failed", "alice", sunday, sunday, "error");
    insert.run("private", "bob", monday, monday, "ready");

    const response = await serveMobile(request("/memos/timeline?ownerId=bob"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual([
      { id: "ready", createdAt: monday, unfinished: false },
      { id: "active", createdAt: monday, unfinished: false },
      { id: "upload", createdAt: sunday, unfinished: true },
      { id: "stale", createdAt: sunday, unfinished: true },
      { id: "failed", createdAt: sunday, unfinished: true },
    ]);
    mocks.session.mockResolvedValueOnce({ ...user, id: "empty" });
    expect(
      await (await serveMobile(request("/memos/timeline"))).json(),
    ).toEqual([]);
  } finally {
    clock.mockRestore();
    db.close();
  }
});
it("pages only the owner's literal matches inside a DST week", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync("migrations/001_initial.sql", "utf8"));
    db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
    mocks.query.mockImplementation((sql: string, values: SQLInputValue[]) =>
      db.prepare(sql).all(...values),
    );
    const insert = db.prepare(`INSERT INTO memos
      (id, owner_id, created_at, updated_at, status, audio_key, transcript)
      VALUES (?, ?, ?, 'now', 'ready', 'audio', ?)`);
    const from = "2026-03-02T08:00:00Z";
    const to = "2026-03-09T07:00:00Z";
    const term = "50%_off";
    const ids = Array.from({ length: 51 }, (_, i) => String(99 - i));
    const last = "2026-03-09T06:59:59.999Z";
    for (const id of ids) insert.run(id, "alice", last, term);
    insert.run("start", "alice", "2026-03-02T08:00:00.000Z", term);
    insert.run("before", "alice", "2026-03-02T07:59:59.999Z", term);
    insert.run("end", "alice", "2026-03-09T07:00:00.000Z", term);
    insert.run("wildcard", "alice", last, "500Xoff");
    insert.run("private", "bob", last, term);

    async function page(offset: number) {
      const params = new URLSearchParams({
        search: " 50%_OFF ",
        from,
        to,
        offset: String(offset),
        ownerId: "bob",
      });
      const response = await serveMobile(request(`/memos?${params}`));
      expect(response.status).toBe(200);
      const { memos, hasMore } = (await response.json()) as {
        memos: { id: string }[];
        hasMore: boolean;
      };
      return { ids: memos.map((memo) => memo.id), hasMore };
    }
    expect(await page(0)).toEqual({ ids: ids.slice(0, 50), hasMore: true });
    expect(await page(50)).toEqual({ ids: ["49", "start"], hasMore: false });
    expect(await page(52)).toEqual({ ids: [], hasMore: false });
  } finally {
    db.close();
  }
});
it.each([
  "from=2026-03-02T08:00:00Z",
  "to=2026-03-09T07:00:00Z",
  "from=invalid&to=2026-03-09T07:00:00Z",
  `search=${"a".repeat(201)}`,
])("rejects invalid list filters: %s", async (params) => {
  expect((await serveMobile(request(`/memos?${params}`))).status).toBe(400);
  expect(mocks.query).not.toHaveBeenCalled();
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

it("leaves all memos intact on session rejection and deletes only the selection on retry", async ({
  onTestFinished,
}) => {
  vi.stubEnv("HARAKUMO_BUCKET_ID", "1");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const id = crypto.randomUUID();
  const sibling = crypto.randomUUID();
  const rows = new Set([id, sibling]);
  const send = () => serveMobile(request(`/memos/${id}/delete`, "POST"));
  mocks.session.mockResolvedValueOnce(null);
  mocks.query
    .mockResolvedValueOnce([])
    .mockImplementationOnce((sql: string, [selected, owner]: string[]) => {
      expect(sql).toContain("DELETE FROM memos WHERE id = ? AND owner_id = ?");
      expect(owner).toBe("alice");
      if (selected && rows.delete(selected))
        return [{ audio_key: "disposable.m4a" }];
      return [];
    });
  expect((await send()).status).toBe(401);
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(rows).toEqual(new Set([id, sibling]));
  expect((await send()).status).toBe(200);
  expect(rows).toEqual(new Set([sibling]));
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith(
    1,
    "disposable.m4a",
  );
});

it("recovers the same uploaded memo after a temporary summary failure", async ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(":memory:");
  const audio = new Uint8Array([1, 2, 3]);
  const read = vi.spyOn(storage, "readAudio").mockResolvedValue(audio);
  onTestFinished(() => {
    read.mockRestore();
    db.close();
  });
  db.exec(readFileSync("migrations/001_initial.sql", "utf8"));
  db.exec(readFileSync("migrations/004_model_usage.sql", "utf8"));
  db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO memos
      (id, owner_id, status, created_at, updated_at, audio_key, audio_bytes, audio_content_type, duration_ms)
      VALUES (?, ?, 'uploading', 'now', 'now', 'synthetic.m4a', ?, 'audio/mp4', 1000)`,
  ).run(id, user.id, audio.length);
  mocks.query.mockImplementation((sql: string, values: SQLInputValue[]) =>
    db.prepare(sql).all(...values),
  );
  const transcript = "I planted basil today.";
  const summary = "Planted basil.";
  mocks.transcribe.mockResolvedValueOnce(transcript);
  mocks.enrich
    .mockRejectedValueOnce(new Error("temporary outage"))
    .mockResolvedValueOnce({
      title: "Garden",
      summary,
      tags: [],
      pullQuote: transcript,
    });
  const path = `/memos/${id}`;
  const confirm = () => serveMobile(request(path + "/confirm", "POST"));
  const failed = await confirm();
  expect(failed.status).toBe(200);
  const failure: unknown = await failed.json();
  expect(failure).toMatchObject({
    id,
    status: "error",
    canRetry: true,
  });
  expect(failure).toHaveProperty("error", expect.stringContaining("retry"));
  expect(await (await serveMobile(request(path))).json()).toMatchObject({
    id,
    status: "error",
    canRetry: true,
    transcript,
  });
  expect(await (await confirm()).json()).toMatchObject({
    id,
    status: "ready",
    canRetry: false,
    error: null,
    summary,
  });
  expect(await (await serveMobile(request(path))).json()).toMatchObject({
    id,
    status: "ready",
    transcript,
    summary,
  });
  expect(db.prepare("SELECT id, audio_key FROM memos").all()).toEqual([
    { id, audio_key: "synthetic.m4a" },
  ]);
  expect(read).toHaveBeenCalledExactlyOnceWith("synthetic.m4a", audio.length);
  expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  expect(mocks.enrich.mock.calls).toEqual([[transcript], [transcript]]);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});
it("retries storage cleanup after processing beat a discard", async ({
  onTestFinished,
}) => {
  vi.stubEnv("HARAKUMO_BUCKET_ID", "1");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync("migrations/001_initial.sql", "utf8"));
    db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
    db.exec(readFileSync("migrations/002_accounts.sql", "utf8"));
    db.exec(readFileSync("migrations/003_delight.sql", "utf8"));
    const id = crypto.randomUUID();
    db.prepare(
      "INSERT INTO memos(id,owner_id,status,created_at,updated_at,audio_key) VALUES (?, 'alice','processing','now','now','synthetic.m4a')",
    ).run(id);
    mocks.query.mockImplementation((sql: string, args: string[]) =>
      db.prepare(sql).all(...args),
    );
    const path = `/memos/${id}`;
    expect((await serveMobile(request(path + "/discard", "POST"))).status).toBe(
      200,
    );
    db.exec("UPDATE memos SET status = 'ready'");
    mocks.deleteObject.mockRejectedValueOnce(new Error("offline"));
    const send = () =>
      serveMobile(request(path + "/delete", "POST", { ownerId: "bob" }));
    expect((await send()).status).toBe(502);
    expect(db.prepare("SELECT id FROM memos").all()).toEqual([]);
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ ok: true });
    expect(mocks.deleteObject).toHaveBeenCalledTimes(2);
    expect(mocks.deleteObject).toHaveBeenLastCalledWith(1, "synthetic.m4a");
    expect(
      db
        .prepare("SELECT owner_id, audio_key FROM cancelled_user_uploads")
        .all(),
    ).toEqual([{ owner_id: "alice", audio_key: null }]);
  } finally {
    mocks.query.mockReset();
    db.close();
  }
});

it("never deletes on read, browser, invalid or unauthenticated requests", async () => {
  const path = `/memos/${crypto.randomUUID()}/delete`;
  expect((await serveMobile(request(path))).status).toBe(404);
  expect(
    (await serveMobile(request("/memos/invalid/delete", "POST"))).status,
  ).toBe(400);
  expect(
    (
      await serveMobile(
        request(path, "POST", undefined, { origin: "https://example.com" }),
      )
    ).status,
  ).toBe(403);
  mocks.session.mockResolvedValueOnce(null);
  expect((await serveMobile(request(path, "POST"))).status).toBe(401);
  expect(mocks.query).not.toHaveBeenCalled();
  expect((await serveMobile(request(path, "POST"))).status).toBe(404);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it("requires a verified native session to delete a draft", async () => {
  const path =
    "/memos/ac8e387f-fb89-4a4e-94e0-12c53658c953/drafts/534356ab-e082-45b3-959f-27da4c402ca2";
  const remove = (headers = {}) =>
    DELETE(request(path, "DELETE", undefined, headers));
  expect(
    (
      await remove({
        authorization: "",
        cookie: "memo_account=valid.test.token",
      })
    ).status,
  ).toBe(401);
  expect((await remove({ origin: "https://example.com" })).status).toBe(403);
  mocks.session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...user, verified: false });
  expect((await remove()).status).toBe(401);
  expect((await remove()).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
});

it("rejects malformed draft paths and unsupported methods before querying", async () => {
  const id = "ac8e387f-fb89-4a4e-94e0-12c53658c953";
  for (const path of [
    `/memos/invalid/drafts/${id}`,
    `/memos/${id}/drafts/invalid`,
  ])
    expect((await serveMobile(request(path, "DELETE"))).status).toBe(400);
  expect(
    (await serveMobile(request(`/memos/${id}/drafts/${id}`, "POST"))).status,
  ).toBe(404);
  expect(
    (await serveMobile(request(`/memos/${id}/drafts`, "DELETE"))).status,
  ).toBe(404);
  expect(mocks.query).not.toHaveBeenCalled();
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
    expect.stringContaining(
      "status IN ('uploading','error') AND transcript IS NULL RETURNING",
    ),
    [id, "alice"],
  );
});
it("rejects invalid, browser and expired-session discard requests before mutation", async () => {
  const path = "/memos/ac8e387f-fb89-4a4e-94e0-12c53658c953/discard";
  expect(
    (await serveMobile(request("/memos/invalid/discard", "POST"))).status,
  ).toBe(400);
  expect(
    (
      await serveMobile(
        request(path, "POST", undefined, { origin: "https://example.com" }),
      )
    ).status,
  ).toBe(403);
  expect((await serveMobile(request(path, "GET"))).status).toBe(404);
  mocks.session.mockResolvedValueOnce(null);
  expect((await serveMobile(request(path, "POST"))).status).toBe(401);
  expect(mocks.query).not.toHaveBeenCalled();
});

const ask = { question: "When?", timezone: "America/Los_Angeles" };
const trip = {
  id: "ac8e387f-fb89-4a4e-94e0-12c53658c953",
  title: "Trip",
  created_at: "2026-01-01T00:00:00Z",
  transcript: "Train leaves Friday",
};
const stay = {
  ...trip,
  id: "ac8e387f-fb89-4a4e-94e0-12c53658c952",
  title: "Hotel",
  transcript: "Check out Sunday",
};
function completion(value: unknown) {
  return { choices: [{ message: { content: JSON.stringify(value) } }] };
}

it("suggests a reminder only for a ready memo owned by the caller", async () => {
  const path = `/memos/${trip.id}/reminder`;
  const suggest = () => serveMobile(request(path, "POST"));
  expect((await serveMobile(request(path))).status).toBe(404);
  expect((await suggest()).status).toBe(404);
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("owner_id = ?"),
    [trip.id, user.id],
  );
  mocks.query.mockResolvedValueOnce([{ ...trip, status: "processing" }]);
  expect((await suggest()).status).toBe(412);
  expect(mocks.complete).not.toHaveBeenCalled();

  const suggestion = { title: "Catch train", description: "Bring ticket" };
  for (const suggestedTime of ["Friday", "Saturday"]) {
    mocks.query
      .mockResolvedValueOnce([{ ...trip, status: "ready" }])
      .mockResolvedValueOnce([{ operations: 1 }]);
    mocks.complete.mockResolvedValueOnce(
      completion({ ...suggestion, suggestedTime }),
    );
    expect(await (await suggest()).json()).toEqual({
      ...suggestion,
      suggestedTime: suggestedTime === "Friday" ? "Friday" : null,
    });
  }
});

it("requires a verified, native bearer session to ask", async () => {
  for (const [headers, status] of [
    [{ authorization: "", cookie: "memo_account=valid.test.token" }, 401],
    [{ "sec-fetch-site": "same-origin" }, 403],
  ] as const) {
    expect(
      (await serveMobile(request("/memos/ask", "POST", ask, headers))).status,
    ).toBe(status);
  }
  mocks.session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...user, verified: false });
  for (const status of [401, 403])
    expect((await serveMobile(request("/memos/ask", "POST", ask))).status).toBe(
      status,
    );
  expect(mocks.query).not.toHaveBeenCalled();
});

it("permits six long turns, bounds the body and reuses web validation", async () => {
  const turn = {
    question: "why?",
    answer: "旅".repeat(4000),
    sourceIds: [trip.id],
  };
  for (const input of [
    { question: " " },
    { question: "a".repeat(2001) },
    { history: Array(7).fill(turn) },
    { extra: "x".repeat(256 * 1024) },
  ]) {
    expect(
      (await serveMobile(request("/memos/ask", "POST", { ...ask, ...input })))
        .status,
    ).toBe(400);
  }
  expect(mocks.query).not.toHaveBeenCalled();
  const response = await serveMobile(
    request("/memos/ask", "POST", { ...ask, history: Array(6).fill(turn) }),
  );
  expect(await response.json()).toEqual({
    answer: expect.stringContaining("no processed memos") as unknown,
    sources: [],
  });
  expect(mocks.complete).not.toHaveBeenCalled();
});

it("answers the iPhone starter with one owner-scoped read and no model call", async () => {
  mocks.query.mockResolvedValueOnce([
    {
      ...trip,
      summary: "You planned a train trip.",
      pull_quote: "leaves Friday",
    },
  ]);
  const response = await serveMobile(
    request("/memos/ask", "POST", {
      ...ask,
      question: "What did I talk about in my latest memo?",
    }),
  );
  expect(await response.json()).toEqual({
    answer: "You planned a train trip.",
    sources: [
      {
        id: trip.id,
        title: trip.title,
        createdAt: trip.created_at,
        quote: "leaves Friday",
      },
    ],
  });
  expect(mocks.query).toHaveBeenCalledTimes(1);
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringMatching(
      /owner_id = \? AND status = 'ready'.*\s+ORDER BY created_at DESC, id DESC LIMIT 1/,
    ),
    ["alice"],
  );
  expect(mocks.complete).not.toHaveBeenCalled();
});

it("falls back to normal retrieval when the saved quote is not verbatim", async () => {
  mocks.query
    .mockResolvedValueOnce([
      { ...trip, summary: "Old", pull_quote: "Saturday" },
    ])
    .mockResolvedValueOnce([trip])
    .mockResolvedValueOnce([{ operations: 1 }]);
  mocks.complete
    .mockResolvedValueOnce(completion({ evidence: [] }))
    .mockResolvedValueOnce(
      completion({ answer: "Friday", sourceIds: [trip.id] }),
    );
  const response = await serveMobile(
    request("/memos/ask", "POST", {
      ...ask,
      question: "What was my last memo about?",
    }),
  );
  expect(await response.json()).toMatchObject({
    answer: "Friday",
    sources: [{ quote: trip.transcript }],
  });
  expect(mocks.complete).toHaveBeenCalledTimes(2);
});

it("does not shortcut a comparison involving the latest memo", async () => {
  await serveMobile(
    request("/memos/ask", "POST", {
      ...ask,
      question: "Summarize my latest memo and compare it with yesterday's.",
    }),
  );
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("LIMIT 96"),
    ["alice", "", ""],
  );
});

it("answers from the bearer owner's memos with exact citations and drops stale history", async () => {
  const turn = { question: "Where?", answer: "Trip", sourceIds: [trip.id] };
  mocks.query
    .mockResolvedValueOnce([trip, stay])
    .mockResolvedValueOnce([{ operations: 1 }]);
  mocks.complete
    .mockResolvedValueOnce(
      completion({
        evidence: [
          { id: trip.id, quote: "fabricated", relevance: 10 },
          { id: "foreign", quote: "private", relevance: 10 },
          { id: trip.id, quote: "leaves Friday", relevance: 9 },
          { id: stay.id, quote: "Check out Sunday", relevance: 8 },
        ],
      }),
    )
    .mockResolvedValueOnce(
      completion({ answer: "Friday to Sunday", sourceIds: [trip.id, stay.id] }),
    );
  const response = await serveMobile(
    request(
      "/memos/ask",
      "POST",
      {
        ...ask,
        ownerId: "bob",
        history: [turn, { ...turn, sourceIds: ["foreign"] }, turn],
      },
      { cookie: "memo_account=bob.test.token" },
    ),
  );
  expect(mocks.session).toHaveBeenCalledWith("valid.test.token");
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("owner_id = ?"),
    ["alice", "", ""],
  );
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("model_usage"),
    ["alice"],
  );
  const prompt: unknown = JSON.parse(
    mocks.complete.mock.calls[0]![0].messages[1]!.content,
  );
  expect(prompt).toMatchObject({
    question: ask.question,
    history: [turn],
    context: expect.stringContaining(ask.timezone) as unknown,
  });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    answer: "Friday to Sunday",
    sources: [
      {
        id: trip.id,
        title: "Trip",
        quote: "leaves Friday",
        createdAt: trip.created_at,
      },
      {
        id: stay.id,
        title: "Hotel",
        quote: "Check out Sunday",
        createdAt: stay.created_at,
      },
    ],
  });
});

it("enforces quota, handles no matches and hides provider errors", async () => {
  mocks.query.mockResolvedValueOnce([trip]);
  const send = () => serveMobile(request("/memos/ask", "POST", ask));
  expect((await send()).status).toBe(429);
  expect(mocks.complete).not.toHaveBeenCalled();
  mocks.query.mockResolvedValue([trip]);
  mocks.complete
    .mockResolvedValueOnce(completion({ evidence: [] }))
    .mockRejectedValueOnce(new Error("private failure"));
  expect(await (await send()).json()).toMatchObject({
    sources: [],
    answer: expect.stringContaining("couldn’t find") as unknown,
  });
  const failed = await send();
  expect(failed.status).toBe(500);
  expect(await failed.text()).not.toContain("private");
});

const day = {
  start: "2026-01-01T00:00:00.000Z",
  end: "2026-01-02T00:00:00.000Z",
  timezone: "UTC",
};
it.each(["/speech", "/memos/digest"])(
  "protects %s with a verified native session",
  async (path) => {
    const send = (headers: Record<string, string> = {}) =>
      serveMobile(
        request(
          path,
          "POST",
          path === "/speech" ? { text: "Hi" } : day,
          headers,
        ),
      );
    expect(
      (
        await send({
          authorization: "",
          cookie: "memo_account=valid.test.token",
        })
      ).status,
    ).toBe(401);
    expect((await send({ origin: "https://example.com" })).status).toBe(403);
    mocks.session
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...user, verified: false });
    expect((await send()).status).toBe(401);
    expect((await send()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  },
);
it("bounds speech, reserves owner quota before generation and streams both voices", async () => {
  const send = (input: unknown) =>
    serveMobile(request("/speech", "POST", input));
  for (const input of [
    { text: " " },
    { text: "a".repeat(4097) },
    { text: "Hello", voice: "other" },
    { action: "transcribe", ticket: "x" },
    { text: "Hi", padding: "x".repeat(20000) },
  ]) {
    expect((await send(input)).status).toBe(400);
  }
  expect(mocks.query).not.toHaveBeenCalled();
  expect((await send({ text: "Hello" })).status).toBe(429);
  expect(mocks.speech).not.toHaveBeenCalled();
  mocks.query.mockResolvedValue([{ operations: 1 }]);
  for (const voice of ["marin", "cedar"]) {
    mocks.speech.mockResolvedValueOnce(new Response("audio"));
    const response = await send({ text: "Hello", voice });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("model_usage"),
      ["alice"],
    );
    expect(mocks.speech).toHaveBeenCalledWith(
      expect.objectContaining({
        voice,
        input: "Hello",
        response_format: "mp3",
      }),
    );
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).toBe("audio");
  }
  mocks.speech.mockRejectedValueOnce(new Error("private detail"));
  const failed = await send({ text: "Hi" });
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain("private");
});
it("uses only the bearer owner's day, with empty, quota and cited digest results", async () => {
  const send = () =>
    serveMobile(request("/memos/digest", "POST", { ...day, ownerId: "bob" }));
  expect(
    (
      await serveMobile(
        request("/memos/digest", "POST", { ...day, end: day.start }),
      )
    ).status,
  ).toBe(400);
  mocks.query.mockResolvedValueOnce([{ ...trip, created_at: day.end }]);
  expect(await (await send()).json()).toEqual({
    answer: expect.stringContaining("No memos") as unknown,
    sources: [],
  });
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("owner_id = ?"),
    ["alice", day.start, day.end],
  );
  mocks.query.mockResolvedValueOnce([trip]);
  expect((await send()).status).toBe(429);
  expect(mocks.complete).not.toHaveBeenCalled();
  mocks.query
    .mockResolvedValueOnce([trip])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ operations: 1 }]);
  mocks.complete
    .mockResolvedValueOnce(
      completion({
        evidence: [{ id: trip.id, quote: trip.transcript, relevance: 10 }],
      }),
    )
    .mockResolvedValueOnce(
      completion({ answer: "Train", sourceIds: [trip.id] }),
    );
  expect(await (await send()).json()).toMatchObject({
    answer: "Train",
    sources: [{ id: trip.id, quote: trip.transcript }],
  });
});

const memoId = "ac8e387f-fb89-4a4e-94e0-12c53658c953";
describe("mobile draft generation", () => {
  const path = `/memos/${memoId}/drafts`;
  const requestId = "534356ab-e082-45b3-959f-27da4c402ca2";
  const input = { kind: "todo", requestId };
  const send = (body: unknown = input) => POST(request(path, "POST", body));
  let db: DatabaseSync;
  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec(readFileSync("migrations/001_initial.sql", "utf8"));
    db.exec(readFileSync("migrations/004_model_usage.sql", "utf8"));
    db.exec("ALTER TABLE memos ADD COLUMN owner_id TEXT");
    db.prepare(
      `INSERT INTO memos
      (id, owner_id, status, transcript, created_at, updated_at, audio_key)
      VALUES (?, ?, 'ready', 'Pack lunch', 'now', 'now', 'private')`,
    ).run(memoId, user.id);
    mocks.query.mockImplementation((sql: string, values: SQLInputValue[]) =>
      db.prepare(sql).all(...values),
    );
    mocks.transform.mockResolvedValue("Synthetic draft");
    return () => db.close();
  });

  it.each(["todo", "x_post", "blog_outline"])(
    "saves %s once across concurrent requests and lost responses",
    async (kind) => {
      const generate = () => send({ kind, requestId });
      const [first, overlap] = await Promise.all([generate(), generate()]);
      expect(first.status).toBe(200);
      expect(first.headers.get("cache-control")).toBe("no-store");
      const action: unknown = await first.json();
      expect(action).toEqual({
        id: requestId,
        kind,
        content: "Synthetic draft",
        created_at: expect.any(String) as unknown,
      });
      expect(await overlap.json()).toEqual(action);
      expect(
        db
          .prepare("SELECT operations FROM model_usage WHERE owner_id = ?")
          .get(user.id),
      ).toEqual({ operations: 1 });
      db.exec("UPDATE model_usage SET operations = 100");
      const replay = await send({ kind, requestId: requestId.toUpperCase() });
      expect(await replay.json()).toEqual(action);
      expect((await send({ kind, requestId: memoId })).status).toBe(429);
      expect(mocks.transform).toHaveBeenCalledExactlyOnceWith(
        "Pack lunch",
        kind,
      );
      const detail = await serveMobile(request(`/memos/${memoId}`));
      expect(await detail.json()).toMatchObject({ actions: [action] });
    },
  );

  it("rejects invalid input and unverified sessions before database access", async () => {
    for (const body of [
      { kind: "todo" },
      { ...input, requestId: "bad" },
      { ...input, kind: "email" },
      { ...input, id: requestId },
    ])
      expect((await send(body)).status).toBe(400);
    expect(
      (await POST(request(path, "POST", input, { authorization: "" }))).status,
    ).toBe(401);
    mocks.session.mockResolvedValueOnce({ ...user, verified: false });
    expect((await send()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.transform).not.toHaveBeenCalled();
  });

  it("checks ownership and readiness before reserving usage", async () => {
    mocks.session.mockResolvedValueOnce({ ...user, id: "bob" });
    expect((await send()).status).toBe(404);
    db.exec("UPDATE memos SET status = 'processing'");
    expect((await send()).status).toBe(412);
    db.exec("UPDATE memos SET status = 'ready', transcript = NULL");
    expect((await send()).status).toBe(412);
    expect(db.prepare("SELECT * FROM model_usage").all()).toEqual([]);
    expect(mocks.transform).not.toHaveBeenCalled();
  });

  it("retries a failed attempt with the same ID without exposing provider errors", async () => {
    mocks.transform.mockRejectedValueOnce(
      new Error("private provider message"),
    );
    const failed = await send();
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({
      error: "Could not generate a draft. Please try again.",
    });
    expect(db.prepare("SELECT * FROM memo_actions").all()).toEqual([]);
    expect(await (await send()).json()).toMatchObject({ id: requestId });
    expect(db.prepare("SELECT operations FROM model_usage").get()).toEqual({
      operations: 2,
    });
    mocks.session.mockResolvedValueOnce({ ...user, id: "bob" });
    expect((await send()).status).toBe(404);
    expect(mocks.transform).toHaveBeenCalledTimes(2);
  });
});

const emailPath = `/memos/${memoId}/email`;
const emailInput = {
  requestId: "534356ab-e082-45b3-959f-27da4c402ca2",
  to: "friend@example.invalid",
  includeSummary: true,
};
it("requires a valid recipient, ownership and transcript before reserving email", async () => {
  const send = (body: unknown) => serveMobile(request(emailPath, "POST", body));
  expect((await send({ ...emailInput, to: "bad" })).status).toBe(400);
  expect((await send({ ...emailInput, requestId: null })).status).toBe(400);
  expect(mocks.query).not.toHaveBeenCalled();
  expect((await send({ ...emailInput, id: emailInput.requestId })).status).toBe(
    404,
  );
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("owner_id = ?"),
    [memoId, user.id],
  );
  mocks.query.mockResolvedValueOnce([{ transcript: null }]);
  expect((await send(emailInput)).status).toBe(412);
  expect(mocks.query).toHaveBeenCalledTimes(2);
  expect(mocks.mail).not.toHaveBeenCalled();
});

it.each([true, false])(
  "reserves mobile email once across retries (summary: %s)",
  async (includeSummary) => {
    const db = new DatabaseSync(":memory:");
    vi.stubEnv("HARAKUMO_PROJECT_ID", "96");
    try {
      db.exec(`
      CREATE TABLE memos (id TEXT, owner_id TEXT, title TEXT, transcript TEXT, summary TEXT);
      CREATE TABLE memo_emails (id TEXT PRIMARY KEY, owner_id TEXT, memo_id TEXT, created_at TEXT, status TEXT);
    `);
      db.prepare(
        "INSERT INTO memos VALUES (?, ?, 'Title', 'Words', 'Overview')",
      ).run(memoId, user.id);
      mocks.query.mockImplementation((sql: string, values: SQLInputValue[]) =>
        db.prepare(sql).all(...values),
      );
      // Simulate a lost acknowledgement after the provider accepted the message.
      if (includeSummary)
        mocks.mail.mockRejectedValueOnce(new Error("timeout"));
      else mocks.mail.mockResolvedValueOnce({ message: { status: "sent" } });
      const send = () =>
        serveMobile(
          request(emailPath, "POST", { ...emailInput, includeSummary }),
        );
      const response = await send();
      expect(response.status).toBe(includeSummary ? 502 : 200);
      if (!includeSummary) expect(await response.json()).toEqual({ ok: true });
      expect((await send()).status).toBe(429);
      expect(mocks.mail).toHaveBeenCalledTimes(1);
      expect(mocks.mail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: emailInput.to,
          text: includeSummary
            ? "Title\n\nSummary\nOverview\n\nTranscript\nWords"
            : "Title\n\nTranscript\nWords",
        }),
      );
    } finally {
      db.close();
      vi.unstubAllEnvs();
    }
  },
);

it("keeps public link changes separate from transcript sends", async () => {
  const path = `/memos/${memoId}/share`;
  for (const enabled of [true, false]) {
    const token = enabled ? crypto.randomUUID() : null;
    mocks.query
      .mockResolvedValueOnce([{ status: "ready" }])
      .mockResolvedValueOnce([{ share_token: token }]);
    const response = await serveMobile(request(path, "POST", { enabled }));
    expect(await response.json()).toEqual({ token });
  }
  expect(mocks.mail).not.toHaveBeenCalled();
});

it("requires password reauthentication as the same verified account before deletion", async () => {
  for (const fresh of [
    null,
    { ...user, verified: false },
    { ...user, id: "bob" },
  ]) {
    mocks.session.mockResolvedValueOnce(user).mockResolvedValueOnce(fresh);
    mocks.auth.mockResolvedValueOnce({ token: "fresh.test.token" });
    const response = await POST(
      request("/delete-account", "POST", { password: "synthetic-password" }),
    );
    expect(response.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.auth).not.toHaveBeenCalledWith(
      "delete-account",
      expect.anything(),
    );
  }
});

it("preserves the identity for retry when the purge cannot commit", async () => {
  mocks.auth.mockResolvedValueOnce({ token: "fresh.test.token" });
  mocks.query.mockRejectedValueOnce(new Error("private database error"));
  const response = await POST(
    request("/delete-account", "POST", { password: "synthetic-password" }),
  );
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private database error");
  expect(mocks.auth).toHaveBeenCalledExactlyOnceWith("login", {
    email: user.email,
    password: "synthetic-password",
  });
});
