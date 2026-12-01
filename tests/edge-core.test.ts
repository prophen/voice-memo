import { describe, expect, it, vi, afterEach } from "vitest";
import { withRuntimeEnv, runtimeEnv } from "../src/server/runtime";
import {
  signVoiceTicket,
  readVoiceTicket,
} from "../src/server/services/voice-ticket";
import { digestDay } from "../src/lib/digest-day";
import { reminderTimeQuote } from "../src/lib/reminder";
import { sessionCookie } from "../src/lib/session";
afterEach(() => vi.useRealTimers());
describe("request environment isolation", () => {
  it("does not leak bindings between interleaved requests or fall back to host secrets", async () => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const a = withRuntimeEnv({ HARAKUMO_API_KEY: "alice" }, async () => {
      await wait;
      return runtimeEnv("HARAKUMO_API_KEY");
    });
    const b = withRuntimeEnv({ HARAKUMO_API_KEY: "bob" }, async () => {
      release();
      await Promise.resolve();
      return runtimeEnv("HARAKUMO_API_KEY");
    });
    expect(await Promise.all([a, b])).toEqual(["alice", "bob"]);
    expect(withRuntimeEnv({}, () => runtimeEnv("PATH"))).toBeUndefined();
  });
  it("retains the deployed session cookie contract", () => {
    expect(
      withRuntimeEnv({ NODE_ENV: "production" }, () =>
        sessionCookie("existing.jwt.token"),
      ),
    ).toBe(
      "memo_account=existing.jwt.token; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800; Secure",
    );
  });
});
describe("question upload tickets", () => {
  it("binds the storage object, size, owner and expiry without trusting browser keys", async () => {
    await withRuntimeEnv({ HARAKUMO_API_KEY: "test-only-key" }, async () => {
      const payload = {
        owner: "alice",
        key: "questions/12345678-abcd/audio.webm",
        size: 10,
        contentType: "audio/webm" as const,
        expires: Date.now() + 1000,
      };
      const ticket = await signVoiceTicket(payload);
      expect(await readVoiceTicket(ticket, "alice")).toEqual(payload);
      await expect(readVoiceTicket(ticket, "bob")).rejects.toThrow();
      const [body, signature] = ticket.split(".");
      const tampered = btoa(
        JSON.stringify({
          ...JSON.parse(atob(body!)),
          key: "memos/private/audio.webm",
        }),
      );
      await expect(
        readVoiceTicket(`${tampered}.${signature}`, "alice"),
      ).rejects.toThrow();
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 2000);
      await expect(readVoiceTicket(ticket, "alice")).rejects.toThrow();
    });
  });
});
describe("Local daily digest", () => {
  it("uses the previous calendar day in the chosen timezone", () => {
    expect(digestDay(new Date("2026-12-01T03:00:00Z"), "America/Los_Angeles")).toEqual({
      start: "2026-11-29T08:00:00.000Z",
      end: "2026-11-30T08:00:00.000Z",
      timezone: "America/Los_Angeles",
    });
  });
  it("does not call the current local day yesterday east of Pacific time", () => {
    expect(digestDay(new Date("2026-12-01T03:00:00Z"), "Asia/Tokyo")).toEqual({
      start: "2026-11-29T15:00:00.000Z", end: "2026-11-30T15:00:00.000Z", timezone: "Asia/Tokyo",
    });
  });
  it("handles 23- and 25-hour daylight-saving days", () => {
    const spring = digestDay(new Date("2026-03-09T18:00:00Z"), "America/Los_Angeles");
    const fall = digestDay(new Date("2026-11-02T18:00:00Z"), "America/Los_Angeles");
    expect(Date.parse(spring.end) - Date.parse(spring.start)).toBe(
      23 * 3600000,
    );
    expect(Date.parse(fall.end) - Date.parse(fall.start)).toBe(25 * 3600000);
  });
});
describe("reminder time quotes", () => {
  it("hides missing, literal-null and invented time phrases", () => {
    for (const candidate of [
      null,
      "null",
      " NULL ",
      "undefined",
      "",
      "tomorrow",
    ])
      expect(
        reminderTimeQuote("Test recording functionality.", candidate),
      ).toBeNull();
  });
  it("keeps an exact time quote from the recording", () =>
    expect(
      reminderTimeQuote(
        "Call her next Tuesday morning.",
        "next Tuesday morning",
      ),
    ).toBe("next Tuesday morning"));
});
