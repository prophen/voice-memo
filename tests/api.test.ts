import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/services/model-usage", () => ({ reserveModelOperation: vi.fn() }));
const mocks = vi.hoisted(() => ({
  spelling: vi.fn(),
  query: vi.fn(),
  mail: vi.fn(),
  presign: vi.fn(),
  deleteObject: vi.fn(),
  transcribe: vi.fn(),
  enrich: vi.fn(),
  readAudio: vi.fn(),
  transform: vi.fn(),
}));
vi.mock("~/server/services/spelling", () => ({ correctSpelling: mocks.spelling }));
vi.mock("~/server/db", () => ({ query: mocks.query }));
vi.mock("~/server/harakumo", () => ({
  getHarakumo: () => ({
    storage: { presign: mocks.presign, deleteObject: mocks.deleteObject },
    mail: { send: mocks.mail },
  }),
}));
vi.mock("~/server/openai", () => ({
  transcribe: mocks.transcribe,
  enrich: mocks.enrich,
  transform: mocks.transform,
}));
vi.mock("~/server/services/storage", () => ({
  readAudio: mocks.readAudio,
  signPlayback: mocks.presign,
}));
import { appRouter } from "../src/server/api/root";
import { processMemo } from "../src/server/services/memos";
const id = "ac8e387f-fb89-4a4e-94e0-12c53658c953";
const row = {
  id,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  status: "uploading",
  error: null,
  audio_key: `memos/${id}/audio.webm`,
  audio_content_type: "audio/webm",
  audio_bytes: 42,
  duration_ms: 1000,
  transcript: null,
  title: null,
  summary: null,
  tags_json: "[]",
  pull_quote: null,
};
async function caller(authenticated = true) {
  const headers = new Headers();
  if (authenticated) headers.set("cookie", "memo_account=valid.test.token");
  return appRouter.createCaller({ headers, responseHeaders: new Headers() });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv(
    "APP_SESSION_SECRET",
    "test-session-secret-with-thirty-two-characters",
  );
  vi.stubEnv("HARAKUMO_BUCKET_ID", "7");
  vi.stubEnv("HARAKUMO_PROJECT_ID", "96");
  vi.stubEnv("HARAKUMO_AUTH_POOL_ID", "21");
  vi.stubEnv("HARAKUMO_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        valid: true,
        claims: {
          sub: "alice",
          email: "alice@example.com",
          email_verified: true,
        },
      }),
    }),
  );
});
describe("authorization and upload contracts", () => {
  it("rejects every private route without a valid session before touching services", async () => {
    const api = await caller(false);
    await expect(api.memos.list()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      api.memos.presignUpload({
        memoId: id,
        contentType: "audio/webm",
        size: 42,
        durationMs: 1000,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(api.memos.byId({ id })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(api.memos.confirmUpload({ memoId: id })).rejects.toMatchObject(
      { code: "UNAUTHORIZED" },
    );
    await expect(api.memos.playbackUrl({ id })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      api.memos.turnInto({ id, kind: "todo", requestId: id }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.presign).not.toHaveBeenCalled();
  });
  it("signs uploads with exact size, content type, cap and real file extension", async () => {
    mocks.presign.mockResolvedValue({
      url: "https://storage.example/signed",
      expiresAt: "later",
    });
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        ...row,
        audio_key: `memos/${id}/audio.m4a`,
        audio_content_type: "audio/mp4",
        audio_bytes: 1234,
        duration_ms: 5000,
      },
    ]);
    const api = await caller();
    const result = await api.memos.presignUpload({
      memoId: id,
      contentType: "audio/mp4",
      size: 1234,
      durationMs: 5000,
    });
    expect(mocks.presign).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        key: `memos/${result.memoId}/audio.m4a`,
        method: "put",
        contentType: "audio/mp4",
        size: 1234,
        maxBytes: 15 * 1024 * 1024,
      }),
    );
  });
});
describe("processing recovery", () => {
  it("does not transcribe a memo already claimed by another request", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...row, status: "processing" }]);
    expect((await processMemo(id, "alice")).status).toBe("processing");
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });
  it("explains silent audio without blaming server settings", async () => {
    mocks.query
      .mockResolvedValueOnce([row])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...row, status: "error" }]);
    mocks.readAudio.mockResolvedValue(Buffer.from("audio"));
    mocks.transcribe.mockRejectedValue(new Error("No speech was transcribed."));
    await processMemo(id, "alice");
    expect(mocks.query.mock.calls[1]?.[1]).toContain(
      "No speech was detected. Play your recording to check it, then record again with the correct microphone selected.",
    );
    expect(mocks.enrich).not.toHaveBeenCalled();
  });
  it("returns memo details without waiting on audio storage", async () => {
    mocks.query
      .mockResolvedValueOnce([{ ...row, status: "ready" }])
      .mockResolvedValueOnce([]);
    const api = await caller();
    expect((await api.memos.byId({ id })).id).toBe(id);
    expect(mocks.presign).not.toHaveBeenCalled();
  });
  it("retains a saved transcript when retrying enrichment", async () => {
    const transcript = "I will record a tutorial tomorrow.";
    mocks.query
      .mockResolvedValueOnce([{ ...row, transcript }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...row, status: "ready", transcript }]);
    mocks.enrich.mockResolvedValue({
      title: "Tutorial",
      summary: "Record a tutorial.",
      tags: ["work"],
      pullQuote: transcript,
    });
    await processMemo(id, "alice");
    expect(mocks.readAudio).not.toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
    expect(mocks.enrich).toHaveBeenCalledWith(transcript);
  });
  it("records a safe error after a storage failure", async () => {
    mocks.query
      .mockResolvedValueOnce([row])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...row, status: "error" }]);
    mocks.readAudio.mockRejectedValue(new Error("secret provider diagnostics"));
    await processMemo(id, "alice");
    expect(mocks.query.mock.calls[1]?.[1]).toContain(
      "Your recording is saved, but processing did not finish. Please retry shortly. You can still play or download the original audio.",
    );
    expect(JSON.stringify(mocks.query.mock.calls)).not.toContain(
      "secret provider diagnostics",
    );
  });
});

describe("upload retry safety", () => {
  it("reuses the supplied memo ID on a repeated upload request", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row]);
    mocks.presign.mockResolvedValue({
      url: "https://storage.example/signed",
      expiresAt: "later",
    });
    const api = await caller();
    const input = {
      memoId: id,
      contentType: "audio/webm" as const,
      size: 42,
      durationMs: 1000,
    };
    expect((await api.memos.presignUpload(input)).memoId).toBe(id);
    expect((await api.memos.presignUpload(input)).memoId).toBe(id);
    expect(mocks.presign).toHaveBeenCalledTimes(2);
  });
  it("cannot re-sign an already processing recording", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...row, status: "processing" }]);
    const api = await caller();
    await expect(
      api.memos.presignUpload({
        memoId: id,
        contentType: "audio/webm",
        size: 42,
        durationMs: 1000,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.presign).not.toHaveBeenCalled();
  });
  it("does not remove a memo after another request has claimed it", async () => {
    mocks.query.mockResolvedValue([]);
    const api = await caller();
    expect(await api.memos.discardUpload({ id })).toEqual({ ok: true });
    expect(mocks.query.mock.calls[0]?.[1]).toEqual([id, "alice", id, "alice"]);
    expect(mocks.query).toHaveBeenCalledWith(
      "DELETE FROM memos WHERE id = ? AND owner_id = ? AND status IN ('uploading','error') AND transcript IS NULL RETURNING audio_key",
      [id, "alice"],
    );
  });
});

describe("private accounts", () => {
  it("rejects another user's memo before playback, drafts, or email", async () => {
    mocks.query.mockResolvedValue([]);
    const api = await caller();
    for (const request of [
      () => api.memos.byId({ id }),
      () => api.memos.playbackUrl({ id }),
      () => api.memos.turnInto({ id, kind: "todo", requestId: id }),
      () =>
        api.memos.email({
          id,
          requestId: id,
          to: "other@example.com",
          includeSummary: true,
        }),
    ]) {
      await expect(request()).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(mocks.query).toHaveBeenCalledWith(
      "SELECT * FROM memos WHERE id = ? AND owner_id = ?",
      [id, "alice"],
    );
    expect(mocks.presign).not.toHaveBeenCalled();
    expect(mocks.transform).not.toHaveBeenCalled();
    expect(mocks.mail).not.toHaveBeenCalled();
  });
  it("scopes listing and processing to the authenticated account", async () => {
    mocks.query.mockResolvedValue([]);
    const api = await caller();
    await api.memos.list();
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE owner_id = ?"),
      ["alice", 51, 0],
    );
    await expect(api.memos.confirmUpload({ memoId: id })).rejects.toMatchObject(
      { code: "NOT_FOUND" },
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE id = ? AND owner_id = ? AND"),
      expect.arrayContaining([id, "alice"]),
    );
    expect(mocks.readAudio).not.toHaveBeenCalled();
  });
  it("requires verified email before any memo operation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            valid: true,
            claims: {
              sub: "alice",
              email: "alice@example.com",
              email_verified: false,
            },
          }),
        ),
      ),
    );
    await expect((await caller()).memos.list()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it("sends plain text only after reserving a unique request", async () => {
    mocks.query
      .mockResolvedValueOnce([
        { ...row, transcript: "<private text>", summary: "Summary" },
      ])
      .mockResolvedValueOnce([{ id }])
      .mockResolvedValueOnce([]);
    mocks.mail.mockResolvedValue({ message: { status: "sent" } });
    await (
      await caller()
    ).memos.email({
      id,
      requestId: id,
      to: "friend@example.com",
      includeSummary: true,
    });
    expect(mocks.mail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "friend@example.com",
        text: expect.stringContaining("<private text>") as unknown,
      }),
    );
    mocks.query
      .mockResolvedValueOnce([{ ...row, transcript: "text" }])
      .mockResolvedValueOnce([]);
    await expect(
      (await caller()).memos.email({
        id,
        requestId: id,
        to: "friend@example.com",
        includeSummary: true,
      }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(mocks.mail).toHaveBeenCalledTimes(1);
  });
});

describe("memo tools and privacy", () => {
  it("deletes only an owner's memo and cleans its recording", async () => {
    mocks.query
      .mockResolvedValueOnce([{ audio_key: row.audio_key }])
      .mockResolvedValueOnce([]);
    mocks.deleteObject.mockResolvedValue({});
    expect(await (await caller()).memos.delete({ id })).toEqual({ ok: true });
    expect(mocks.query).toHaveBeenCalledWith(
      "DELETE FROM memos WHERE id = ? AND owner_id = ? RETURNING audio_key",
      [id, "alice"],
    );
    expect(mocks.deleteObject).toHaveBeenCalledWith(7, row.audio_key);
  });
  it("supports retrying recording cleanup after the note was deleted", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ audio_key: row.audio_key }])
      .mockResolvedValueOnce([]);
    expect(await (await caller()).memos.delete({ id })).toEqual({ ok: true });
    expect(mocks.deleteObject).toHaveBeenCalledWith(7, row.audio_key);
  });
  it("reports storage deletion failures instead of claiming success", async () => {
    mocks.query.mockResolvedValueOnce([{ audio_key: row.audio_key }]);
    mocks.deleteObject.mockRejectedValue(new Error("storage unavailable"));
    await expect((await caller()).memos.delete({ id })).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
  });
  it("rejects foreign memo sharing, reminders, draft deletion and deletion", async () => {
    mocks.query.mockResolvedValue([]);
    const api = await caller();
    for (const request of [
      () => api.memos.share({ id, enabled: true }),
      () => api.memos.reminder({ id }),
      () => api.memos.deleteDraft({ id, draftId: id }),
      () => api.memos.delete({ id }),
    ])
      await expect(request()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });
  it("deletes a draft only within its owning memo", async () => {
    mocks.query.mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    await (await caller()).memos.deleteDraft({ id, draftId: id });
    expect(mocks.query).toHaveBeenCalledWith(
      "DELETE FROM memo_actions WHERE id = ? AND memo_id = ?",
      [id, id],
    );
  });
  it("revokes public links and exposes tokens only on private details", async () => {
    mocks.query
      .mockResolvedValueOnce([{ ...row, status: "ready" }])
      .mockResolvedValueOnce([{ share_token: null }]);
    expect(await (await caller()).memos.share({ id, enabled: false })).toEqual({
      token: null,
    });
    expect(mocks.query.mock.calls[1]?.[1]).toEqual([
      0,
      expect.any(String),
      id,
      "alice",
    ]);
  });
  it("searches the whole owner library with literal wildcard escaping", async () => {
    mocks.query.mockResolvedValue([]);
    await (await caller()).memos.list({ search: "100%_", offset: 0 });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("COALESCE(transcript"),
      ["alice", "%100\\%\\_%", 51, 0],
    );
  });
  it("filters the log to a week from the jar shelf", async () => {
    mocks.query.mockResolvedValue([]);
    await (await caller()).memos.list({
      offset: 0,
      range: {
        from: "2026-11-23T05:00:00.000Z",
        to: "2026-11-30T05:00:00.000Z",
      },
    });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("AND created_at >= ? AND created_at < ?"),
      [
        "alice",
        "2026-11-23T05:00:00.000Z",
        "2026-11-30T05:00:00.000Z",
        51,
        0,
      ],
    );
  });
  it("lists the owner's memo timeline with unfinished uploads marked", async () => {
    mocks.query.mockResolvedValue([
      { ...row, status: "ready" },
      { ...row, id: "b", status: "error" },
    ]);
    expect(await (await caller()).memos.timeline()).toEqual([
      { id, createdAt: row.created_at, unfinished: false },
      { id: "b", createdAt: row.created_at, unfinished: true },
    ]);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM memos WHERE owner_id = ?"),
      ["alice", 5000],
    );
  });
  it("returns a same-origin playback URL after checking ownership", async () => {
    mocks.query.mockResolvedValue([row]);
    expect((await (await caller()).memos.playbackUrl({ id })).url).toMatch(
      /^\/api\/audio\//,
    );
    expect(mocks.presign).not.toHaveBeenCalled();
  });
});


describe("memo spelling corrections", () => {
  const edit = { id, field: "transcript" as const, original: "Helo world", text: "Hello world" };
  it("requires authentication for editing and suggestions", async () => {
    const api = await caller(false);
    await expect(api.memos.updateText(edit)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(api.memos.correctSpelling({ id, text: edit.original })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it("does not edit another owner's memo", async () => {
    mocks.query.mockResolvedValueOnce([]);
    await expect((await caller()).memos.updateText(edit)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.query).toHaveBeenCalledExactlyOnceWith(expect.any(String), [id, "alice"]);
  });
  it.each(["transcript", "summary"] as const)("saves %s with atomic ownership and conflict guards", async (field) => {
    mocks.query.mockResolvedValueOnce([{ ...row, status: "ready" }]).mockResolvedValueOnce([{ id }]);
    await expect((await caller()).memos.updateText({ ...edit, field })).resolves.toEqual({ ok: true });
    const [sql, values] = mocks.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("SET transcript = ?, summary = ?, title = ?, pull_quote = ?, tags_json = ?");
    expect(sql).toContain(`owner_id = ? AND status = 'ready' AND ${field} = ? AND updated_at = ?`);
    expect(values).toEqual([field === "transcript" ? edit.text : null, field === "summary" ? edit.text : null, null, null, "[]", expect.any(String), id, "alice", edit.original, row.updated_at]);
  });
  it.each(["transcript", "summary"] as const)("propagates corrections from %s atomically to all memo fields", async (field) => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("CREATE TABLE memos (id TEXT, owner_id TEXT, status TEXT, updated_at TEXT, transcript TEXT, summary TEXT, title TEXT, tags_json TEXT, pull_quote TEXT)");
      db.prepare("INSERT INTO memos VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, "alice", "ready", row.updated_at, "Helo world. Helo again.", "Helo world. Helo again.", "Helo world", '["helo", "world", "hello"]', "Helo world");
      mocks.query.mockImplementation(async (sql: string, params: SQLInputValue[]) => db.prepare(sql).all(...params));
      const api = await caller();
      await api.memos.updateText({ id, field, original: "Helo world. Helo again.", text: "Hello world. Helo again." });
      expect(db.prepare("SELECT transcript, summary, title, tags_json, pull_quote FROM memos WHERE id = ?").get(id)).toEqual({
        transcript: "Hello world. Hello again.", summary: "Hello world. Hello again.", title: "Hello world", tags_json: '["hello","world"]', pull_quote: "Hello world",
      });
      await expect(api.memos.updateText({ id, field, original: "Helo world. Helo again.", text: "Other text" })).rejects.toMatchObject({ code: "CONFLICT" });
      // Opting out edits just the selected text; the corrected quote is retained.
      await api.memos.updateText({ id, field, original: "Hello world. Hello again.", text: "Hi world. Hello again.", applyThroughout: false });
      expect(db.prepare("SELECT pull_quote FROM memos WHERE id = ?").get(id)).toEqual({ pull_quote: "Hello world" });
      // A concurrent change to any memo field must prevent the whole stale write.
      mocks.query.mockImplementation(async (sql: string, params: SQLInputValue[]) => {
        if (sql.startsWith("UPDATE memos")) db.prepare("UPDATE memos SET title = ?, updated_at = ? WHERE id = ?").run("Concurrent title", "new revision", id);
        return db.prepare(sql).all(...params);
      });
      await expect(api.memos.updateText({ id, field, original: "Hi world. Hello again.", text: "Hey world. Hello again." })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(db.prepare("SELECT title, pull_quote FROM memos WHERE id = ?").get(id)).toEqual({ title: "Concurrent title", pull_quote: "Hello world" });
    } finally {
      db.close();
    }
  });
  it("rejects a stale edit instead of overwriting it", async () => {
    mocks.query.mockResolvedValueOnce([{ ...row, status: "ready" }]).mockResolvedValueOnce([]);
    await expect((await caller()).memos.updateText(edit)).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("rejects editing during processing and blank text", async () => {
    mocks.query.mockResolvedValueOnce([{ ...row, status: "processing" }]);
    const api = await caller();
    await expect(api.memos.updateText(edit)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(api.memos.updateText({ ...edit, text: "  " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
  it("returns spelling suggestions without persisting them", async () => {
    mocks.query.mockResolvedValueOnce([{ ...row, status: "ready" }]);
    mocks.spelling.mockResolvedValueOnce({ text: edit.text });
    await expect((await caller()).memos.correctSpelling({ id, text: edit.original })).resolves.toEqual({ text: edit.text });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
  it("leaves text untouched when spelling fails", async () => {
    mocks.query.mockResolvedValueOnce([{ ...row, status: "ready" }]);
    mocks.spelling.mockRejectedValueOnce(new Error("truncated"));
    await expect((await caller()).memos.correctSpelling({ id, text: edit.original })).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
});
