import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { isIPv4 } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const user = {
  id: "local-upload",
  email: "upload@example.invalid",
  verified: true,
};
const transcript = "Synthetic audio for the local upload check.";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const api = "/api/mobile/v1/";

export function testOrigin(value) {
  const url = new URL(value);
  if (
    value !== url.origin ||
    url.protocol !== "https:" ||
    !isIPv4(url.hostname) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) ||
    url.port === "0"
  ) {
    throw new Error(
      "Expected a canonical HTTPS origin on a private IPv4 address",
    );
  }
  return url;
}

class Failure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function json(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) throw new Failure(413, "Body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString()) ?? {};
  } catch {
    throw new Failure(400, "Invalid JSON");
  }
}

export function createBackend(origin, password) {
  const target = testOrigin(origin);
  if (typeof password !== "string" || password.length < 16)
    throw new Error("Supply a disposable passphrase (16+ characters)");
  const directory = mkdtempSync(join(tmpdir(), "thoughtjar-upload-"));
  const db = new DatabaseSync(join(directory, "run.sqlite"));
  db.exec(`
    CREATE TABLE memos (
      id TEXT PRIMARY KEY, size INTEGER, durationMs INTEGER, createdAt TEXT,
      digest TEXT, transcript TEXT
    );
    CREATE TABLE attempts (
      id TEXT PRIMARY KEY, memoId TEXT, expected INTEGER, received INTEGER,
      state TEXT, updatedAt TEXT
    );
  `);
  let token;
  const grants = new Map();
  const audio = (id) => join(directory, id + ".m4a");
  const find = (id) => db.prepare("SELECT * FROM memos WHERE id=?").get(id);
  function memo(row) {
    const { id, durationMs, createdAt, transcript } = row;
    return {
      id,
      durationMs,
      createdAt,
      transcript,
      status: transcript ? "ready" : "uploading",
      canRetry: !!row.digest && !transcript,
      audioContentType: "audio/mp4",
    };
  }

  async function put(req, key) {
    const id = grants.get(key);
    if (!id || req.headers.authorization !== undefined)
      throw new Failure(403, "Invalid upload grant");
    grants.delete(key);
    const session = token;
    const { size } = find(id);
    if (
      req.headers["content-type"] !== "audio/mp4" ||
      req.headers["content-length"] !== String(size)
    )
      throw new Failure(400, "Wrong type or length");

    const attempt = randomUUID();
    const part = join(directory, attempt + ".part");
    const hash = createHash("sha256");
    let received = 0;
    db.prepare("INSERT INTO attempts VALUES(?,?,?,0,'receiving',?)").run(
      attempt,
      id,
      size,
      new Date().toISOString(),
    );
    const update = db.prepare(
      "UPDATE attempts SET received=?,state=?,updatedAt=? WHERE id=?",
    );
    function record(state) {
      update.run(received, state, new Date().toISOString(), attempt);
    }
    try {
      for await (const chunk of req) {
        received += chunk.length;
        if (received > size) throw new Failure(413, "Excess audio");
        appendFileSync(part, chunk);
        hash.update(chunk);
        record("receiving");
      }
      if (received !== size || !req.complete)
        throw new Failure(400, "Incomplete audio");
      if (session !== token) throw new Failure(403, "Session ended");
      const digest = hash.digest("hex");
      // A previous attempt may finish after the phone has already retried.
      const previous = find(id).digest;
      if (previous && previous !== digest)
        throw new Failure(409, "Audio changed");
      if (!previous) {
        renameSync(part, audio(id));
        db.prepare("UPDATE memos SET digest=? WHERE id=?").run(digest, id);
      }
      record("complete");
      return { ok: true };
    } catch (error) {
      record("failed");
      throw error;
    } finally {
      rmSync(part, { force: true });
    }
  }

  async function route(req) {
    if (req.headers.host !== target.host)
      throw new Failure(421, "Wrong origin");
    const { url, method } = req;
    if (method === "PUT" && url.startsWith("/put/"))
      return put(req, url.slice(5));
    if (!url.startsWith(api)) throw new Failure(404, "Unknown route");
    const path = url.slice(api.length);
    if (method === "POST" && path === "login") {
      const input = await json(req);
      if (input.email !== user.email || input.password !== password)
        throw new Failure(401, "Use the fixture account");
      grants.clear();
      token = randomUUID();
      return { token, user };
    }
    if (!token || req.headers.authorization !== "Bearer " + token)
      throw new Failure(401, "Sign in locally");
    if (method === "GET" && path === "session") return user;
    if (method === "POST" && path === "logout") {
      token = undefined;
      grants.clear();
      return { ok: true };
    }
    if (method === "GET" && path === "memos")
      return {
        memos: db.prepare("SELECT * FROM memos").all().map(memo),
        hasMore: false,
      };
    if (method === "POST" && path === "uploads") {
      const { memoId: id, size, durationMs, contentType } = await json(req);
      if (!token || req.headers.authorization !== "Bearer " + token)
        throw new Failure(401, "Session ended");
      if (
        typeof id !== "string" ||
        !uuid.test(id) ||
        contentType !== "audio/mp4" ||
        !Number.isInteger(size) ||
        size < 1 ||
        size > 15 * 1024 * 1024 ||
        !Number.isInteger(durationMs) ||
        durationMs < 1 ||
        durationMs > 900000
      )
        throw new Failure(400, "Invalid recording");
      db.prepare(
        "INSERT OR IGNORE INTO memos(id,size,durationMs,createdAt) VALUES(?,?,?,?)",
      ).run(id, size, durationMs, new Date().toISOString());
      const row = find(id);
      if (row.transcript || row.size !== size || row.durationMs !== durationMs)
        throw new Failure(409, "Memo conflict");
      const key = randomUUID();
      for (const [old, memoId] of grants) if (memoId === id) grants.delete(old);
      grants.set(key, id);
      return { memoId: id, url: origin + "/put/" + key };
    }
    const match = /^memos\/([^/]+)(?:\/(confirm|audio))?$/.exec(path);
    if (match && uuid.test(match[1])) {
      const [, id, action] = match;
      const row = find(id);
      if (!row) throw new Failure(404, "Unknown memo");
      if (method === "GET" && !action) return memo(row);
      if (method === "GET" && action === "audio" && row.digest)
        return readFileSync(audio(id));
      if (method === "POST" && action === "confirm") {
        if (!row.digest) throw new Failure(409, "Upload incomplete");
        db.prepare(
          "UPDATE memos SET transcript=? WHERE id=? AND transcript IS NULL",
        ).run(transcript, id);
        return memo(find(id));
      }
    }
    throw new Failure(404, "Unknown route");
  }

  async function handle(req, res) {
    try {
      const result = await route(req);
      const binary = Buffer.isBuffer(result);
      res.writeHead(200, {
        "Content-Type": binary ? "audio/mp4" : "application/json",
        "Cache-Control": "no-store",
      });
      res.end(binary ? result : JSON.stringify(result));
    } catch (error) {
      if (res.destroyed) return;
      const known = error instanceof Failure;
      res.writeHead(known ? error.status : 500, {
        "Content-Type": "application/json",
      });
      res.end(
        JSON.stringify({
          error: known ? error.message : "Local request failed",
        }),
      );
    }
  }
  return { directory, handle, close: () => db.close() };
}
