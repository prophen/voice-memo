import { describe, expect, it } from "vitest";
import { groupWeeks, nextWeek, seeded, weekStart } from "../src/lib/weeks";

const memo = (id: string, date: Date, unfinished = false) => ({
  id,
  createdAt: date.toISOString(),
  unfinished,
});

describe("weekly jars", () => {
  it("starts weeks on local Monday at midnight", () => {
    // Sunday belongs to the week that began the previous Monday.
    expect(weekStart(new Date(2026, 10, 29, 23, 30))).toEqual(
      new Date(2026, 10, 23),
    );
    expect(weekStart(new Date(2026, 10, 30, 0, 5))).toEqual(
      new Date(2026, 10, 30),
    );
    expect(weekStart(new Date(2026, 11, 2, 12))).toEqual(
      new Date(2026, 10, 30),
    );
    expect(nextWeek(new Date(2026, 10, 30))).toEqual(new Date(2026, 11, 7));
  });

  it("always leads with the current week and skips empty past weeks", () => {
    const now = new Date(2026, 11, 1, 18);
    const weeks = groupWeeks(
      [
        memo("a", new Date(2026, 10, 25, 9)),
        memo("b", new Date(2026, 10, 24, 9), true),
        memo("c", new Date(2026, 10, 3, 9)),
      ],
      now,
    );
    expect(weeks.map((week) => week.start)).toEqual([
      new Date(2026, 10, 30),
      new Date(2026, 10, 23),
      new Date(2026, 10, 2),
    ]);
    expect(weeks[0]?.memos).toEqual([]);
    expect(weeks[1]?.memos.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("keeps memos from a fast clock in the current week", () => {
    const now = new Date(2026, 11, 1, 18);
    const weeks = groupWeeks([memo("x", new Date(2026, 11, 9))], now);
    expect(weeks).toHaveLength(1);
    expect(weeks[0]?.memos.map((item) => item.id)).toEqual(["x"]);
  });

  it("places each firefly from its memo id deterministically", () => {
    expect(seeded("ac8e387f")).toEqual(seeded("ac8e387f"));
    expect(seeded("ac8e387f")).not.toEqual(seeded("bc8e387f"));
    for (const value of seeded("ac8e387f")) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
