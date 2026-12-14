import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { verify } from "./verify.mjs";

const [url, directory] = process.argv.slice(2);
assert.match(
  url,
  /^https:\/\/thoughtjar-render-staging\.[a-z0-9-]+\.workers\.dev$/,
);
const { BENCHMARK_SECRET } = JSON.parse(
  readFileSync(
    execFileSync(
      "git",
      ["rev-parse", "--git-path", "thoughtjar-staging.json"],
      { encoding: "utf8" },
    ).trim(),
  ),
);
const request = (path, body) =>
  fetch(url + path, {
    redirect: "error",
    headers: {
      authorization: "Bearer " + BENCHMARK_SECRET,
      "content-type": "application/json",
    },
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
  });
assert.equal((await fetch(url + "/jobs")).status, 404);
assert.equal(
  (await request("/jobs", { url: "https://example.org" })).status,
  400,
);
for (const aspect of ["portrait", "landscape"]) {
  const id = crypto.randomUUID();
  const input = {
    version: 1,
    id,
    aspect,
    fixture: "pulse-60-v1",
    fps: 30,
    durationMs: 60000,
  };
  const response = await request("/jobs", input);
  assert.equal(response.status, 202);
  const path = "/jobs/" + id;
  console.log(await response.json());
  assert.equal((await request("/jobs", input)).status, 200);
  assert.equal(
    (await request("/jobs", { ...input, id: crypto.randomUUID() })).status,
    409,
  );
  let job;
  for (let i = 0; i < 135; i++) {
    await delay(5000);
    const status = await request(path);
    assert.equal(status.status, 200);
    job = await status.json();
    if (i % 6 === 0) console.log(job.state, job.errors, job.startupMs);
    if (["failed", "succeeded"].includes(job.state)) break;
  }
  console.log(job);
  writeFileSync(
    directory + "/" + aspect + ".json",
    JSON.stringify(job, null, 2),
  );
  assert.equal(job.state, "succeeded");
  assert.equal((await fetch(url + path + "/output")).status, 404);
  const output = await request(path + "/output");
  assert.equal(output.status, 200);
  assert.equal(output.headers.get("content-type"), "video/mp4");
  const file = directory + "/" + aspect + ".mp4";
  const bytes = new Uint8Array(await output.arrayBuffer());
  assert.equal(bytes.length, job.metrics.bytes);
  writeFileSync(file, bytes);
  console.log(verify(file, aspect));
}
