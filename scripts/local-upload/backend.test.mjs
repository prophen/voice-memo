import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBackend, testOrigin } from "./backend.mjs";

const origin = "https://192.168.1.20:8443";
const host = new URL(origin).host;
const api = "/api/mobile/v1/";
const id = randomUUID();
const audio = Buffer.alloc(8192, 42);
const recording = {
  memoId: id,
  size: audio.length,
  durationMs: 1000,
  contentType: "audio/mp4",
};
const putHeaders = {
  "content-type": "audio/mp4",
  "content-length": String(audio.length),
};

async function fixture(t) {
  const password = randomUUID();
  const backend = createBackend(origin, password);
  const db = new DatabaseSync(join(backend.directory, "run.sqlite"), {
    readOnly: true,
  });
  t.after(() => {
    db.close();
    backend.close();
    rmSync(backend.directory, { recursive: true });
  });
  async function send(method, url, headers, body = [], complete = true) {
    const response = {
      writeHead(status) {
        this.status = status;
      },
      end(data) {
        this.body = Buffer.isBuffer(data) ? data : JSON.parse(data);
      },
    };
    await backend.handle(
      {
        method,
        url,
        headers: { host, ...headers },
        complete,
        [Symbol.asyncIterator]: async function* () {
          yield* body;
        },
      },
      response,
    );
    return response;
  }
  const login = await send("POST", api + "login", {}, [
    Buffer.from(JSON.stringify({ email: "upload@example.invalid", password })),
  ]);
  assert.equal(login.status, 200);
  const auth = { authorization: "Bearer " + login.body.token };
  const call = (method, path, input) =>
    send(
      method,
      api + path,
      auth,
      input ? [Buffer.from(JSON.stringify(input))] : [],
    );
  async function grant() {
    const result = await call("POST", "uploads", recording);
    assert.equal(result.status, 200);
    assert.equal(result.body.memoId, id);
    const url = new URL(result.body.url);
    assert.equal(url.origin, origin);
    assert.match(url.pathname, /^\/put\/[a-f0-9-]+$/);
    return url.pathname;
  }
  return { send, call, grant, db, auth, directory: backend.directory };
}

test("only canonical private HTTPS origins are accepted", () => {
  for (const value of [
    "http://10.1.1.1",
    "https://0.0.0.0",
    "https://172.32.1.1",
    "https://example.invalid",
    "https://10.1.1.1:0",
    origin + "/",
    origin + "?x",
    "https://user@10.1.1.1",
    "https://10.1",
  ])
    assert.throws(() => testOrigin(value));
  for (const value of [origin, "https://172.31.2.1", "https://10.0.0.1"])
    assert.equal(testOrigin(value).origin, value);
});

test("reject wrong host, unknown routes, unauthorized access and stale grants", async (t) => {
  const { send, call, grant, auth } = await fixture(t);
  assert.equal((await send("GET", api + "session", {})).status, 401);
  assert.equal(
    (await send("POST", api + "login", {}, [Buffer.from("{}")])).status,
    401,
  );
  assert.equal(
    (await send("GET", api + "session", { ...auth, host: "example.invalid" }))
      .status,
    421,
  );
  assert.equal((await call("GET", "session")).body.verified, true);
  assert.equal((await call("POST", "live")).status, 404);
  assert.equal(
    (await call("POST", "uploads", { ...recording, memoId: "../bad" })).status,
    400,
  );
  const stale = await grant();
  const path = await grant();
  assert.equal((await send("PUT", stale, putHeaders, [audio])).status, 403);
  assert.equal(
    (await send("PUT", path, { ...putHeaders, ...auth }, [audio])).status,
    403,
  );
  assert.equal((await call("POST", "logout")).status, 200);
  assert.equal((await call("GET", "session")).status, 401);
  assert.equal((await send("PUT", path, putHeaders, [audio])).status, 403);
});

test("disconnect records incomplete bytes; same-ID retry publishes one exact file and transcript", async (t) => {
  const { send, call, grant, db, directory } = await fixture(t);
  const path = "memos/" + id;
  const confirm = () => call("POST", path + "/confirm");
  assert.equal((await call("GET", path)).status, 404);
  const put = await grant();
  function* interrupted() {
    yield audio.subarray(0, 512);
    const progress = db.prepare("SELECT * FROM attempts").get();
    assert.equal(progress.received, 512);
    assert.ok(progress.received < progress.expected);
    assert.equal(progress.state, "receiving");
    throw new Error("connection lost");
  }
  assert.equal(
    (await send("PUT", put, putHeaders, interrupted(), false)).status,
    500,
  );
  assert.equal(db.prepare("SELECT state FROM attempts").get().state, "failed");
  assert.deepEqual(
    readdirSync(directory).filter((x) => /part$|m4a$/.test(x)),
    [],
  );
  assert.equal((await call("GET", path)).body.status, "uploading");
  assert.equal((await confirm()).status, 409);
  assert.equal((await call("GET", path + "/audio")).status, 404);
  assert.equal((await send("PUT", put, putHeaders, [audio])).status, 403);
  assert.equal(
    (await send("PUT", await grant(), putHeaders, [audio])).status,
    200,
  );
  const ready = (await confirm()).body;
  assert.equal(ready.status, "ready");
  assert.equal(ready.id, id);
  assert.equal(ready.transcript, "Synthetic audio for the local upload check.");
  assert.deepEqual((await confirm()).body, ready);
  assert.deepEqual((await call("GET", "memos")).body, {
    memos: [ready],
    hasMore: false,
  });
  assert.deepEqual((await call("GET", path + "/audio")).body, audio);
  assert.equal((await call("POST", "uploads", recording)).status, 409);
  assert.deepEqual(
    db
      .prepare("SELECT received FROM attempts ORDER BY rowid")
      .all()
      .map((r) => r.received),
    [512, audio.length],
  );
});

test("length mismatch or incomplete framing cannot publish audio", async (t) => {
  const { send, call, grant } = await fixture(t);
  for (const [body, complete, status] of [
    [audio.subarray(1), true, 400],
    [Buffer.concat([audio, audio]), true, 413],
    [audio, false, 400],
  ]) {
    assert.equal(
      (await send("PUT", await grant(), putHeaders, [body], complete)).status,
      status,
    );
    assert.equal((await call("POST", "memos/" + id + "/confirm")).status, 409);
  }
});
