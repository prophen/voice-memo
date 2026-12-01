import { afterEach, describe, expect, it, vi } from "vitest";
import {
  exactQuote,
  pullQuote,
  uploadInput,
  MAX_AUDIO_BYTES,
  MAX_DURATION_MS,
} from "../src/lib/memo";
import { verifySession, sessionCookie } from "../src/lib/session";
import { createQuery } from "../src/lib/sql";
afterEach(() => vi.unstubAllEnvs());
describe("verbatim quotes", () => {
  it("keeps a valid exact quote", () => {
    expect(
      exactQuote(
        "One small idea. Tomorrow I will make it happen.",
        "Tomorrow I will make it happen.",
      ),
    ).toBe("Tomorrow I will make it happen.");
  });
  it("maps normalized whitespace back to the exact original span", () => {
    const text =
      "Intro. I want\n  to make a short tutorial about recording voice memos. After.";
    const quote = exactQuote(
      text,
      "I want to make a short tutorial about recording voice memos.",
    );
    expect(quote).toBe(
      "I want\n  to make a short tutorial about recording voice memos.",
    );
    expect(text.includes(quote)).toBe(true);
  });
  it("replaces invented quotes with a real strong sentence", () => {
    const text =
      "Hey. I need to record a useful tutorial about this project tomorrow.";
    expect(exactQuote(text, "A completely made up deadline")).toBe(
      "I need to record a useful tutorial about this project tomorrow.",
    );
  });
  it("handles empty candidates and short transcripts", () => {
    expect(exactQuote("Buy milk.", "")).toBe("Buy milk.");
    expect(exactQuote("", "")).toBe("");
  });
});
describe("pull quotes", () => {
  const work =
    "I keep putting off the rollback plan because I don't believe we'll need it. Which is exactly when you need it. So today I'm writing the rollback doc first.";
  it("keeps a strong pick", () => {
    expect(
      pullQuote(
        "Okay, so the bakery thing again. If the sourdough sells out by 10, that's the answer.",
        "If the sourdough sells out by 10, that's the answer.",
      ),
    ).toBe("If the sourdough sells out by 10, that's the answer.");
  });
  it("replaces a throwaway fragment with a real sentence", () => {
    expect(
      pullQuote(
        "Hey, so, grocery list. Eggs, oat milk, the good bread, and batteries for the smoke alarm. That's it.",
        "That's it.",
      ),
    ).toBe(
      "Eggs, oat milk, the good bread, and batteries for the smoke alarm.",
    );
  });
  it("adds the sentence a leaning line depends on", () => {
    const quote = pullQuote(work, "Which is exactly when you need it.");
    expect(quote).toBe(
      "I keep putting off the rollback plan because I don't believe we'll need it. Which is exactly when you need it.",
    );
    expect(work.includes(quote)).toBe(true);
  });
  it("keeps a leaning line that opens the memo", () => {
    expect(
      pullQuote(
        "Which is the whole point of it all.",
        "Which is the whole point of it all.",
      ),
    ).toBe("Which is the whole point of it all.");
  });
});
describe("signed sessions", () => {
  it("rejects legacy cookies and revoked tokens", async () => {
    expect(
      await verifySession("1234567890.nonce.legacy-signature-with-dashes!"),
    ).toBe(false);
    expect(await verifySession(undefined)).toBe(false);
    vi.stubEnv("HARAKUMO_AUTH_POOL_ID", "21");
    vi.stubEnv("HARAKUMO_API_KEY", "test-key");
    vi.stubEnv("HARAKUMO_AUTH_CLIENT_SECRET", "test-auth-secret");
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: false, reason: "revoked" }),
    });
    vi.stubGlobal("fetch", fetcher);
    expect(await verifySession("signed.test.token")).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "https://harakumo.com/api/auth-pools/21/verify",
      expect.objectContaining({
        cache: "no-store",
        headers: {
          authorization: "Bearer test-auth-secret",
          "content-type": "application/json",
        },
      }),
    );
  });
  it("secures production cookies and permits localhost development", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookie("x")).toContain("; Secure");
    expect(sessionCookie("x")).toContain("HttpOnly");
    expect(sessionCookie("", true)).toContain("Max-Age=0");
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookie("x")).not.toContain("; Secure");
  });
});
describe("storage boundaries", () => {
  const valid = { contentType: "audio/mp4", size: 1234, durationMs: 12_000 };
  it("accepts supported audio and rejects oversized or unsupported input", () => {
    expect(uploadInput.safeParse(valid).success).toBe(true);
    for (const override of [
      { size: 0 },
      { size: MAX_AUDIO_BYTES + 1 },
      { durationMs: MAX_DURATION_MS + 1 },
      { contentType: "text/html" },
    ])
      expect(uploadInput.safeParse({ ...valid, ...override }).success).toBe(
        false,
      );
  });
});
it("keeps SQL values separate from executable statements", async () => {
  const execute = vi.fn().mockResolvedValue({ results: [{ id: "memo" }] });
  const query = createQuery(execute);
  const hostile = "'); DROP TABLE memos; --";
  expect(
    await query("SELECT id FROM memos WHERE title = ?", [hostile]),
  ).toEqual([{ id: "memo" }]);
  expect(execute).toHaveBeenCalledWith("SELECT id FROM memos WHERE title = ?", [
    hostile,
  ]);
});

describe("mutation origin checks", () => {
  it("rejects null, malformed, cross-site and missing-header browser mutations", async () => {
    const { allowedMutation } = await import("../src/lib/request");
    const request = (origin: string, custom = "1") =>
      new Request("https://memos.example/api/trpc", {
        method: "POST",
        headers: { host: "memos.example", origin, "x-voice-memo": custom },
      });
    expect(allowedMutation(request("https://memos.example"))).toBe(true);
    for (const origin of ["null", "not a URL", "https://attacker.example"])
      expect(allowedMutation(request(origin))).toBe(false);
    expect(allowedMutation(request("https://memos.example", ""))).toBe(false);
  });
});

describe("single-container draft deduplication", () => {
  it("shares overlapping work and releases failed operations for retry", async () => {
    const { singleFlight } = await import("../src/lib/single-flight");
    const run = singleFlight<string>();
    const work = vi.fn().mockResolvedValue("saved");
    expect(await Promise.all([run("draft", work), run("draft", work)])).toEqual(
      ["saved", "saved"],
    );
    expect(work).toHaveBeenCalledTimes(1);
    await expect(
      run("bad", () => Promise.reject(new Error("failed"))),
    ).rejects.toThrow("failed");
    expect(await run("bad", () => Promise.resolve("retry"))).toBe("retry");
  });
});
