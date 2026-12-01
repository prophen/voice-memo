// Weekly jars: memos are grouped into local-time weeks starting Monday.

export type TimelineMemo = {
  id: string;
  createdAt: string;
  unfinished: boolean;
};

export type Week = {
  /** Local Monday 00:00 of this week. */
  start: Date;
  /** Local Monday 00:00 of the following week. */
  end: Date;
  memos: TimelineMemo[];
};

export function weekStart(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  // getDay(): Sunday is 0, so Sunday belongs to the week that began 6 days earlier.
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

export function nextWeek(start: Date) {
  // Calendar arithmetic, not +7×24h, so DST changes keep weeks on midnight.
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
}

/**
 * Groups memos (newest first) into weeks. The current week is always first,
 * even when empty; past weeks appear only when they hold memos.
 */
export function groupWeeks(memos: TimelineMemo[], now = new Date()): Week[] {
  const current = weekStart(now);
  const weeks = new Map<number, Week>([
    [current.getTime(), { start: current, end: nextWeek(current), memos: [] }],
  ]);
  for (const memo of memos) {
    const created = new Date(memo.createdAt);
    if (Number.isNaN(created.getTime())) continue;
    const start = weekStart(created);
    // A memo stamped after this week (clock skew) still counts as this week.
    const key = Math.min(start.getTime(), current.getTime());
    let week = weeks.get(key);
    if (!week) {
      week = { start, end: nextWeek(start), memos: [] };
      weeks.set(key, week);
    }
    week.memos.push(memo);
  }
  return [...weeks.values()].sort(
    (a, b) => b.start.getTime() - a.start.getTime(),
  );
}

/** Stable 0..1 values from a memo id, so a firefly keeps its place in the jar. */
export function seeded(id: string) {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const next = () => {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    return ((hash ^= hash >>> 16) >>> 0) / 4294967296;
  };
  return [next(), next()] as const;
}

export function shelfLabel(start: Date) {
  return start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
