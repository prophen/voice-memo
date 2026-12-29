import { beforeEach, describe, expect, it, vi } from "vitest";
import { calendarFile } from "../src/lib/calendar";
import { audioRange } from "../src/lib/audio-range";
const mocks = vi.hoisted(() => ({ completion: vi.fn(), query: vi.fn() }));
vi.mock("~/server/openai", () => ({
  models: { text: "test" },
  getOpenAI: () => ({ chat: { completions: { create: mocks.completion } } }),
}));
// These pre-existing fixtures model accounts without an age restriction. Keep
// their ordered query assertions; the age-access suite exercises the real policy.
vi.mock("~/server/db", () => ({
  query: (sql: string, params?: unknown[]) =>
    sql === "SELECT band FROM account_age_access WHERE owner_id=?"
      ? Promise.resolve([])
      : params === undefined
        ? (mocks.query(sql) as Promise<unknown[]>)
        : (mocks.query(sql, params) as Promise<unknown[]>),
}));
import {
  answerFromMemos,
  asksForLatest,
  dailyDigest,
} from "../src/server/services/assistant";
const source = {
  id: "one",
  title: "Demo",
  created_at: "2026-11-29T12:00:00.000Z",
  updated_at: "2026-11-29T12:00:00.000Z",
  transcript: "Prepare the Harakumo demo next week.",
};
const response = (data: unknown) => ({
  choices: [{ message: { content: JSON.stringify(data) } }],
});
beforeEach(() => vi.resetAllMocks());
describe("grounded voice answers", () => {
  it.each(["pots", "new pots"])(
    "finds a quantity for %s when extraction misses it",
    async (item) => {
      const transcript = "On Saturday I'll plant basil and buy two blue pots.";
      mocks.completion
        .mockResolvedValueOnce(response({ evidence: [] }))
        .mockResolvedValueOnce(
          response({ answer: "Two.", sourceIds: ["one"] }),
        );
      const result = await answerFromMemos(
        `How many ${item} did I want?`,
        [{ ...source, transcript }],
        "today",
      );
      expect(result.sources).toMatchObject([{ id: "one", quote: transcript }]);
      expect(JSON.stringify(mocks.completion.mock.calls[1])).toContain(
        transcript,
      );
    },
  );
  it("ranks an older count ahead of thirty mentions without quantities", async () => {
    const recent = Array.from({ length: 30 }, (_, i) => ({
      ...source,
      id: String(i),
      transcript: "Look at pots.",
    }));
    mocks.completion
      .mockResolvedValueOnce(response({ evidence: [] }))
      .mockResolvedValueOnce(response({ answer: "Two.", sourceIds: ["one"] }));
    const result = await answerFromMemos(
      "How many pots?",
      [...recent, { ...source, transcript: "Buy two blue pots." }],
      "today",
    );
    expect(result.sources[0]?.quote).toBe("Buy two blue pots.");
  });
  it("prefers a fractional amount over numbers in unrelated sentences", async () => {
    const recent = Array.from({ length: 30 }, (_, i) => ({
      ...source,
      id: String(i),
      transcript: "I bought 3 plates. I need flour.",
    }));
    mocks.completion
      .mockResolvedValueOnce(response({ evidence: [] }))
      .mockResolvedValueOnce(
        response({ answer: "A quarter cup.", sourceIds: ["one"] }),
      );
    const result = await answerFromMemos(
      "How much flour?",
      [...recent, { ...source, transcript: "Add a quarter cup of flour." }],
      "today",
    );
    expect(result.sources[0]?.quote).toBe("Add a quarter cup of flour.");
  });
  it("cites the later passage containing the count", async () => {
    const transcript =
      "Look at three pots. " + "Gardening. ".repeat(90) + "Buy two blue pots.";
    mocks.completion
      .mockResolvedValueOnce(response({ evidence: [] }))
      .mockResolvedValueOnce(
        response({ answer: "Two.", sourceIds: ["one:1"] }),
      );
    const result = await answerFromMemos(
      "How many pots?",
      [{ ...source, transcript }],
      "today",
    );
    expect(result.sources[0]?.id).toBe("one");
    expect(result.sources[0]?.quote).toContain("Buy two blue pots.");
  });
  it("keeps the no-match response when the item has no stated quantity", async () => {
    mocks.completion
      .mockResolvedValueOnce(response({ evidence: [] }))
      .mockResolvedValueOnce(response({ answer: "Unknown", sourceIds: [] }));
    const result = await answerFromMemos(
      "How many pots did I want?",
      [{ ...source, transcript: "I need to buy pots." }],
      "today",
    );
    expect(result.sources).toEqual([]);
    expect(result.answer).toContain("supporting details");
    expect(mocks.completion).toHaveBeenCalledTimes(2);
  });
  it("does not infer a quantity from an unrelated word or an earlier question", async () => {
    mocks.completion.mockResolvedValue(response({ evidence: [] }));
    const result = await answerFromMemos(
      "user: How many spots?\npip: Two.\nuser: How many pots?",
      [{ ...source, transcript: "Two spots." }],
      "today",
    );
    expect(result.sources).toEqual([]);
    expect(mocks.completion).toHaveBeenCalledTimes(1);
  });
  it("discards invented quotes and IDs before answering", async () => {
    mocks.completion.mockResolvedValue(
      response({
        evidence: [
          { id: "someone-else", quote: source.transcript, relevance: 10 },
          { id: "one", quote: "An invented plan", relevance: 10 },
        ],
      }),
    );
    const answer = await answerFromMemos("demo?", [source], "today");
    expect(answer.sources).toEqual([]);
    expect(mocks.completion).toHaveBeenCalledTimes(1);
  });
  it("preserves the best quote when two extracted quotes share a memo ID", async () => {
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [
            { id: "one", quote: "next week", relevance: 10 },
            { id: "one", quote: "demo", relevance: 5 },
          ],
        }),
      )
      .mockResolvedValueOnce(
        response({ answer: "Next week.", sourceIds: ["one"] }),
      );
    const result = await answerFromMemos(
      "When is the demo?",
      [source],
      "today",
    );
    expect(result.sources[0]?.quote).toBe("next week");
  });
  it("returns exact citations and passes dates to final synthesis", async () => {
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [{ id: "one", quote: source.transcript, relevance: 10 }],
        }),
      )
      .mockResolvedValueOnce(
        response({
          answer: "You planned a demo next week.",
          sourceIds: ["one"],
        }),
      );
    const answer = await answerFromMemos("demo?", [source], "today");
    expect(answer.sources[0]).toMatchObject({
      id: "one",
      quote: source.transcript,
    });
    expect(JSON.stringify(mocks.completion.mock.calls[1])).toContain(
      source.created_at,
    );
  });
  it("uses follow-up history for retrieval and synthesis but still requires memo evidence", async () => {
    const history = [
      {
        question: "What was my demo plan?",
        answer: "Prepare the Harakumo demo.",
        sourceIds: [source.id],
      },
    ];
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [{ id: "one", quote: source.transcript, relevance: 10 }],
        }),
      )
      .mockResolvedValueOnce(
        response({ answer: "Next week.", sourceIds: ["one"] }),
      );
    const result = await answerFromMemos(
      "When was that?",
      [source],
      "today",
      history,
    );
    expect(result.sources[0]?.id).toBe("one");
    for (const call of mocks.completion.mock.calls)
      expect(JSON.stringify(call)).toContain("What was my demo plan?");
    mocks.completion.mockResolvedValue(response({ evidence: [] }));
    expect(
      (await answerFromMemos("When was that?", [source], "today", history))
        .sources,
    ).toEqual([]);
  });
  it("excludes deleted memo answers and dependent follow-ups from model input", async () => {
    const history = [
      {
        question: "Old plan?",
        answer: "Deleted secret plan.",
        sourceIds: ["deleted"],
      },
      {
        question: "Compare with that secret plan.",
        answer: "A comparison.",
        sourceIds: [source.id],
      },
    ];
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [
            { id: source.id, quote: source.transcript, relevance: 10 },
          ],
        }),
      )
      .mockResolvedValueOnce(
        response({ answer: "Current memo only.", sourceIds: [source.id] }),
      );
    await answerFromMemos("What remains?", [source], "today", history);
    expect(mocks.completion).toHaveBeenCalledTimes(2);
    for (const call of mocks.completion.mock.calls) {
      const request = JSON.stringify(call);
      expect(request).not.toContain("secret plan");
      expect(request).toContain(source.transcript);
    }
  });
  it("answers 'my last memo' from the newest memo even when the extractor skips it", async () => {
    const older = {
      ...source,
      id: "layout",
      title: "Layout Issues in App Testing",
      created_at: "2026-12-01T08:00:00.000Z",
      transcript: "So I'm testing the app. Something happened to the layout.",
    };
    const newest = {
      ...source,
      id: "demo",
      title: "Demo Recording of ThoughtJar Features",
      created_at: "2026-12-01T18:20:00.000Z",
      transcript: "Okay, so I'm here to record a demo of ThoughtJar.",
    };
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [{ id: "layout", quote: older.transcript, relevance: 8 }],
        }),
      )
      .mockResolvedValueOnce(
        response({ answer: "Your demo.", sourceIds: ["demo"] }),
      );
    const question =
      "user: is there a theme?\nassistant: Not really.\nuser: Um, what was my last memo about";
    const answer = await answerFromMemos(question, [older, newest], "today");
    expect(answer.sources[0]).toMatchObject({
      id: "demo",
      quote: newest.transcript,
    });
    const extraction = JSON.stringify(mocks.completion.mock.calls[0]);
    expect(extraction).toContain('\\"recency\\":1');
    const synthesis = JSON.stringify(mocks.completion.mock.calls[1]);
    expect(synthesis).toContain("Demo Recording of ThoughtJar Features");
  });
  it("only treats explicit latest-memo questions as recency lookups", () => {
    expect(asksForLatest("what was my last memo about")).toBe(true);
    expect(asksForLatest("summarize my most recent notes")).toBe(true);
    expect(asksForLatest("the one I just recorded")).toBe(true);
    expect(asksForLatest("what did I say last week")).toBe(false);
    expect(
      asksForLatest(
        "user: my latest memo?\nassistant: ok\nuser: any job leads?",
      ),
    ).toBe(false);
  });
  it("rejects a final citation outside retrieved evidence", async () => {
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [{ id: "one", quote: source.transcript, relevance: 10 }],
        }),
      )
      .mockResolvedValueOnce(
        response({ answer: "Wrong", sourceIds: ["foreign"] }),
      );
    await expect(answerFromMemos("demo?", [source], "today")).rejects.toThrow(
      "grounded",
    );
  });
  it("searches two batches at a time and keeps tied evidence in library order", async () => {
    const sources = Array.from({ length: 6 }, (_, i) => ({
      ...source,
      id: String(i),
      transcript: String(i).repeat(10000),
    }));
    const release: (() => void)[] = [];
    const batch = (id: string) =>
      response({
        evidence: [{ id, quote: id, relevance: 9 }],
      });
    mocks.completion
      .mockImplementationOnce(
        () => new Promise((resolve) => release.push(() => resolve(batch("0")))),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => release.push(() => resolve(batch("2")))),
      )
      .mockResolvedValueOnce(batch("4"))
      .mockResolvedValueOnce(response({ answer: "Found", sourceIds: ["0"] }));
    const pending = answerFromMemos("anything", sources, "today");
    expect(mocks.completion).toHaveBeenCalledTimes(2);
    release[1]!();
    release[0]!();
    await pending;
    const [request] = mocks.completion.mock.calls[3]! as [
      { messages: { content: string }[] },
    ];
    const synthesis = JSON.parse(request.messages[1]!.content) as {
      evidence: { id: string }[];
    };
    expect(synthesis.evidence.map(({ id }) => id)).toEqual(["0", "2", "4"]);
  });
  it("searches beyond the first page and chunks long transcripts", async () => {
    const sources = Array.from({ length: 60 }, (_, i) => ({
      ...source,
      id: String(i),
      transcript: "a".repeat(1500),
    }));
    mocks.completion.mockResolvedValue(response({ evidence: [] }));
    await answerFromMemos("anything", sources, "today");
    expect(mocks.completion.mock.calls.length).toBeGreaterThan(1);
    const requests = JSON.stringify(mocks.completion.mock.calls);
    expect(requests).toContain("59");
  });
  it("reuses the saved recap when today gains memos and excludes today from generation", async () => {
    let cached: { fingerprint: string; content: string } | undefined;
    let today = {
      ...source,
      id: "today",
      created_at: "2026-11-30T10:00:00.000Z",
    };
    mocks.query.mockImplementation(async (sql: string, args: string[]) => {
      if (sql.includes("FROM memos")) return [source, today];
      if (sql.startsWith("SELECT content")) return cached ? [cached] : [];
      if (sql.startsWith("INSERT INTO daily_digests")) {
        cached = { fingerprint: args[2]!, content: args[3]! };
        return [];
      }
      return [{ operations: 1 }];
    });
    mocks.completion
      .mockResolvedValueOnce(
        response({
          evidence: [
            { id: source.id, quote: source.transcript, relevance: 10 },
          ],
        }),
      )
      .mockResolvedValueOnce(
        response({
          answer: "You planned the demo on November 29.",
          sourceIds: [source.id],
        }),
      );
    const first = await dailyDigest(
      "alice",
      "2026-11-29T00:00:00.000Z",
      "2026-11-30T00:00:00.000Z",
      "UTC",
    );
    today = { ...today, updated_at: "2026-11-30T11:00:00.000Z" };
    const second = await dailyDigest(
      "alice",
      "2026-11-29T00:00:00.000Z",
      "2026-11-30T00:00:00.000Z",
      "UTC",
    );
    expect(second).toEqual(first);
    expect(mocks.completion).toHaveBeenCalledTimes(2);
    const call = mocks.completion.mock.calls[0]![0] as {
      messages: { content: string }[];
    };
    const request = JSON.parse(call.messages[1]!.content) as {
      memos: { id: string }[];
    };
    expect(request.memos.map((memo) => memo.id)).toEqual([source.id]);
  });
  it("does not generate or bill for an empty yesterday", async () => {
    mocks.query.mockResolvedValue([
      { ...source, created_at: "2026-11-28T12:00:00.000Z" },
    ]);
    const result = await dailyDigest(
      "alice",
      "2026-11-29T00:00:00.000Z",
      "2026-11-30T00:00:00.000Z",
      "UTC",
    );
    expect(result.sources).toEqual([]);
    expect(mocks.completion).not.toHaveBeenCalled();
  });
});
describe("calendar exports", () => {
  it("escapes event injection, uses UTC, and folds UTF-8 lines", () => {
    const ics = calendarFile(
      "Call, then; plan\nEND:VEVENT",
      "é".repeat(100),
      "2026-12-01T09:00:00-08:00",
      "test",
    );
    expect(ics).toContain("DTSTART:20261201T170000Z");
    expect(ics).toContain("DTEND:20261201T173000Z");
    expect(ics).toContain("SUMMARY:Call\\, then\\; plan\\nEND:VEVENT");
    expect(ics).toContain("TRIGGER:-PT10M");
    for (const line of ics.split("\r\n"))
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
  it("rejects invalid dates", () =>
    expect(() => calendarFile("x", "", "invalid", "id")).toThrow());
});
describe("audio ranges", () => {
  it("supports full, open-ended, bounded and suffix requests", () => {
    expect(audioRange(null, 100)).toBeNull();
    expect(audioRange("bytes=0-1", 100)).toEqual({ start: 0, end: 1 });
    expect(audioRange("bytes=50-", 100)).toEqual({ start: 50, end: 99 });
    expect(audioRange("bytes=-20", 100)).toEqual({ start: 80, end: 99 });
    expect(audioRange("bytes=0-999", 100)).toEqual({ start: 0, end: 99 });
  });
  it("rejects invalid and unsatisfiable ranges", () => {
    for (const header of [
      "bytes=100-",
      "bytes=9-2",
      "bytes=-0",
      "bytes=-",
      "bytes=0-1,5-6",
    ])
      expect(audioRange(header, 100)).toBe(false);
  });
});
