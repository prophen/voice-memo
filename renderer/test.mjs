import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { manifest, composition } from "./fixture.mjs";
mock.module("@cloudflare/containers", {
  namedExports: { Container: class {} },
});
const { Renderer, default: worker } = await import("./worker.mjs");
const input = {
  id: crypto.randomUUID(),
  fixture: "pulse-60-v1",
  aspect: "portrait",
  fps: 30,
  durationMs: 60000,
  version: 1,
};
function runner() {
  const state = new Map();
  const r = new Renderer();
  r.ctx = {
    blockConcurrencyWhile: (fn) => fn(),
    storage: {
      get: (key) => state.get(key),
      put: (key, value) =>
        typeof key === "string"
          ? state.set(key, value)
          : Object.entries(key).forEach(([k, v]) => state.set(k, v)),
      delete: (key) => state.delete(key),
    },
  };
  r.schedule = mock.fn();
  r.destroy = async () => {};
  r.containerFetch = async () => Response.json({ ...input, state: "running" });
  return r;
}
test("only fixed fixture data is accepted", () => {
  for (const change of [
    { url: "https://example.org" },
    { aspect: "square" },
    { durationMs: 60001 },
    { html: "<script>" },
    { id: "../" },
  ]) {
    assert.equal(manifest.safeParse({ ...input, ...change }).success, false);
  }
  assert.match(
    composition("landscape"),
    /data-width="1920" data-height="1080"/,
  );
});
test("unauthenticated requests never reach the container", async () => {
  assert.equal(
    (await worker.fetch(new Request("https://example.org/jobs"), {}, {}))
      .status,
    404,
  );
});
test("duplicates are idempotent and a conflicting job is refused", async () => {
  const r = runner();
  assert.equal((await r.submit(input)).status, 202);
  assert.equal((await r.submit(input)).status, 200);
  assert.equal(
    (await r.submit({ ...input, id: crypto.randomUUID() })).status,
    409,
  );
  assert.equal((await r.submit({ ...input, aspect: "landscape" })).status, 409);
  assert.equal(r.schedule.mock.callCount(), 1);
});
test("a restarted container cannot publish a lost job", async () => {
  const r = runner();
  await r.submit(input);
  await r.tick(input.id);
  r.containerFetch = async () => Response.json(null);
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).error, "restart");
  assert.equal(
    (await r.submit({ ...input, id: crypto.randomUUID() })).status,
    202,
  );
});
test("expired work releases capacity", async () => {
  const r = runner();
  await r.submit(input);
  (await r.status(input.id)).started -= 610000;
  await r.tick(input.id);
  assert.equal((await r.status(input.id)).state, "failed");
  assert.equal(await r.ctx.storage.get("active"), undefined);
});
