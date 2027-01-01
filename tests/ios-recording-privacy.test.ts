import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync("ios/Thoughtjar/ThoughtjarApp.swift", "utf8");

function view(name: string) {
  const start = app.indexOf(`private var ${name}: some View {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return app.slice(start, app.indexOf("\n    }", start));
}

describe("iPhone recording privacy", () => {
  it("links both account states and the age check to the public web policy", () => {
    const route = "/privacy";
    expect(readFileSync("src/spa/main.tsx", "utf8")).toContain(
      `if (path === "${route}") return <PrivacyPolicy />`,
    );
    expect(view("recordingPrivacy")).toContain(
      `Link(destination: URL(string: "https://thoughtjar.app${route}")!)`,
    );
    expect(view("recordingPrivacy")).toContain('accountAction("Privacy policy",');
    expect(readFileSync("ios/Thoughtjar/AgeAccessView.swift", "utf8")).toContain(
      `Link("Privacy policy", destination: URL(string: "https://thoughtjar.app${route}")!)`,
    );
    for (const name of ["signIn", "accountSheet"]) {
      expect(view(name)).toContain("recordingPrivacy");
    }
  });

  it("distinguishes upload attempts, retained copies and offline retry", () => {
    expect(view("recorderCard")).toMatch(
      /When you stop.*this iPhone.*automatically tries to upload.*transcription/,
    );
    expect(view("recordingPrivacy")).toMatch(/copy stays.*after sync/);
    expect(view("recordingPrivacy")).toMatch(/Harakumo.*OpenAI/);
    expect(view("accountSheet")).toContain("Sync saved recordings");
    expect(view("library")).toContain("Sync saved recordings");
  });
});
