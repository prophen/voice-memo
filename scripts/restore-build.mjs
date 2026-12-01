import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const manifest = JSON.parse(await readFile("build-manifest.json", "utf8"));
const archive = "production-build.tar.gz";
assert.equal(createHash("sha256").update(await readFile(archive)).digest("hex"), manifest.sha256);
execFileSync("tar", ["-xzf", archive], { stdio: "inherit" });
assert.equal((await readFile(".next/BUILD_ID", "utf8")).trim(), manifest.buildId);
console.log("Verified and restored the precompiled Next.js build.");
