import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import nextEnv from "@next/env";

// Run through deploy:prepare so checks and compilation precede packaging.
const root = process.cwd();
const destination = resolve(root, ".git/deployment/package");
const { parsedEnv = {} } = nextEnv.loadEnvConfig(root);
const secrets = Object.values(parsedEnv).filter((value) => value.length >= 8);
const skip = new Set(["cache", "dev"]);
async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (directory === join(root, ".next") && skip.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Unexpected symlink: ${path}`);
    if (entry.isDirectory()) await inspect(path);
    else {
      if (entry.name.endsWith(".node")) throw new Error(`Native build artifact: ${path}`);
      const data = await readFile(path);
      if (secrets.some((secret) => data.includes(Buffer.from(secret))))
        throw new Error(`Environment value found in build artifact: ${path}`);
    }
  }
}
await readFile(".next/BUILD_ID", "utf8");
await inspect(join(root, ".next"));
await inspect(join(root, "public"));
await rm(destination, { recursive: true, force: true });
await mkdir(join(destination, "scripts"), { recursive: true });
await cp("public", join(destination, "public"), { recursive: true });
await cp("docs", join(destination, "docs"), { recursive: true });
await cp("README.md", join(destination, "README.md"));
await cp("next.config.js", join(destination, "next.config.js"));
const source = JSON.parse(await readFile("package.json", "utf8"));
const runtime = {
  name: source.name,
  version: source.version,
  private: true,
  type: "module",
  scripts: { build: "node scripts/restore-build.mjs", start: "next start" },
  dependencies: source.dependencies,
  engines: source.engines,
};
await writeFile(join(destination, "package.json"), JSON.stringify(runtime, null, 2) + "\n");
await cp("package-lock.json", join(destination, "package-lock.json"));
execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: destination, stdio: "inherit" });
const archive = join(destination, "production-build.tar.gz");
const metadataFlags = process.platform === "darwin" ? ["--no-xattrs", "--no-mac-metadata"] : [];
execFileSync("tar", [...metadataFlags, "--exclude=.next/cache", "--exclude=.next/dev", "-czf", archive, ".next"], { cwd: root });
const sha256 = createHash("sha256").update(await readFile(archive)).digest("hex");
await writeFile(join(destination, "build-manifest.json"), JSON.stringify({ sha256, buildId: (await readFile(".next/BUILD_ID", "utf8")).trim() }) + "\n");
await cp("scripts/restore-build.mjs", join(destination, "scripts/restore-build.mjs"));
console.log(`Production package prepared: ${destination}`);
