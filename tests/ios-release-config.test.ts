import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function infoPlistPath() {
  const directory = mkdtempSync(join(tmpdir(), "thoughtjar-build-number-"));
  temporaryDirectories.push(directory);
  const path = join(directory, "Info.plist");
  writeFileSync(
    path,
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>app.thoughtjar.ios</string><key>CFBundleVersion</key><string>1</string></dict></plist>`,
  );
  return path;
}

const python = spawnSync("python3", ["--version"]);
describe.skipIf(python.status !== 0)("iOS release scripts", () => {
  it("writes an explicit TestFlight build number to the app plist", () => {
    const path = infoPlistPath();
    const result = spawnSync(
      "python3",
      ["ios/scripts/set-build-number.py", path, `${path}.derived`],
      {
        encoding: "utf8",
        env: { ...process.env, TESTFLIGHT_BUILD_NUMBER: "42" },
      },
    );

    expect(result.status).toBe(0);
    expect(readFileSync(`${path}.derived`, "utf8")).toMatch(
      /<key>CFBundleVersion<\/key>\s*<string>42<\/string>/,
    );
  });

  it("uses the current timestamp when no build number is supplied", () => {
    const path = infoPlistPath();
    const before = Math.floor(Date.now() / 1000);
    const env = { ...process.env };
    delete env.TESTFLIGHT_BUILD_NUMBER;
    const result = spawnSync(
      "python3",
      ["ios/scripts/set-build-number.py", path, `${path}.derived`],
      {
        encoding: "utf8",
        env,
      },
    );
    const version = readFileSync(`${path}.derived`, "utf8").match(
      /<key>CFBundleVersion<\/key>\s*<string>(\d+)<\/string>/,
    );

    expect(result.status).toBe(0);
    expect(version).not.toBeNull();
    expect(Number(version?.[1])).toBeGreaterThanOrEqual(before);
    expect(Number(version?.[1])).toBeLessThanOrEqual(
      Math.floor(Date.now() / 1000),
    );
  });

  it("rejects a non-numeric TestFlight build number", () => {
    const result = spawnSync(
      "python3",
      ["ios/scripts/set-build-number.py", infoPlistPath(), infoPlistPath()],
      {
        encoding: "utf8",
        env: { ...process.env, TESTFLIGHT_BUILD_NUMBER: "invalid" },
      },
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("must be a positive integer");
  });

  it.skipIf(existsSync("/Volumes/Expansion"))(
    "uses default Xcode storage when Expansion is not mounted",
    () => {
      const result = spawnSync(
        "python3",
        ["ios/scripts/configure-build-storage.py"],
        {
          encoding: "utf8",
        },
      );

      expect(result.status).toBe(0);
      expect(result.stderr).toContain("using default Xcode build storage");
    },
  );
});
