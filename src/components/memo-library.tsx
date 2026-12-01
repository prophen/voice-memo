"use client";
import { useEffect, useMemo, useState } from "react";
import { Link } from "~/components/navigation";
import { api } from "~/trpc/react";
import { durationLabel } from "~/lib/memo";
import { MorningRewind } from "./memo-assistant";
import { Search } from "lucide-react";
import { Firefly, Jar } from "./mascot";
import { Recorder, type JarSummary } from "./recorder";
import { groupWeeks, shelfLabel, type Week } from "~/lib/weeks";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function fireflies(week: Week, now: number) {
  // Oldest first so each firefly keeps its spot as new ones arrive.
  return [...week.memos].reverse().map((memo) => ({
    id: memo.id,
    glow:
      1 -
      0.6 *
        Math.min(1, Math.max(0, now - Date.parse(memo.createdAt)) / WEEK_MS),
    unfinished: memo.unfinished,
  }));
}

const statusLabel: Record<string, string> = {
  processing: "Transcribing…",
  uploading: "Upload unconfirmed",
  error: "Failed",
};

function dayLabel(date: Date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function MemoLibrary() {
  const utils = api.useUtils();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [weekKey, setWeekKey] = useState<number | null>(null);
  const timeline = api.memos.timeline.useQuery(undefined, {
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  });
  // Weeks and firefly brightness are measured from when the timeline loaded.
  const now = timeline.dataUpdatedAt;
  const weeks = useMemo(
    () => (timeline.data ? groupWeeks(timeline.data, new Date(now)) : null),
    [timeline.data, now],
  );
  const week = weeks?.find((item) => item.start.getTime() === weekKey);
  const memos = api.memos.list.useQuery(
    {
      offset,
      search,
      range: week
        ? { from: week.start.toISOString(), to: week.end.toISOString() }
        : undefined,
    },
    { refetchOnWindowFocus: false, retry: false },
  );
  // Anything that refreshes the log (saves, deletes, retries) refreshes the jars.
  const { refetch: refetchTimeline } = timeline;
  useEffect(() => {
    if (memos.dataUpdatedAt) void refetchTimeline();
  }, [memos.dataUpdatedAt, refetchTimeline]);
  const all = memos.data?.memos ?? [];
  const [processing, setProcessing] = useState<{
    id: string;
    durationMs: number;
    createdAt: string;
  } | null>(null);
  const visible =
    processing && !search && offset === 0 && (!week || week === weeks?.[0])
      ? [
          {
            ...processing,
            title: null,
            summary: null,
            tags: [],
            status: "processing" as const,
          },
          ...all.filter((memo) => memo.id !== processing.id),
        ]
      : all;
  const groups = new Map<string, typeof visible>();
  for (const memo of visible) {
    const day = new Date(memo.createdAt).toDateString();
    const items = groups.get(day);
    if (items) items.push(memo);
    else groups.set(day, [memo]);
  }
  const empty =
    !!memos.data && !visible.length && !search && !week && offset === 0;
  const thisWeek = weeks?.[0];
  const jar: JarSummary | undefined = thisWeek && {
    fireflies: fireflies(thisWeek, now),
    unfinished: thisWeek.memos
      .filter((memo) => memo.unfinished)
      .map((memo) => memo.id),
    lastWeek: weeks.length > 1 ? (weeks[1]?.memos.length ?? 0) : null,
  };
  const shelf = weeks && weeks.length > 1 && (
    <nav className="jar-shelf" aria-label="Weekly jars">
      <ol>
        {weeks.map((item, index) => {
          const key = item.start.getTime();
          const label = index === 0 ? "This week" : shelfLabel(item.start);
          return (
            <li key={key}>
              <button
                type="button"
                className={index === 0 ? "shelf-jar current" : "shelf-jar"}
                aria-pressed={weekKey === key}
                aria-label={`${index === 0 ? "This week" : `Week of ${label}`}: ${item.memos.length} ${item.memos.length === 1 ? "memo" : "memos"}`}
                onClick={() => {
                  setWeekKey(weekKey === key ? null : key);
                  setOffset(0);
                }}
              >
                <Jar fireflies={fireflies(item, now)} wave={false} />
                <span>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
  return (
    <main id="main" className="wrap page">
      <h1 className="sr-only">Your memos</h1>
      <Recorder
        empty={empty}
        jar={jar}
        shelf={shelf}
        onProcessing={setProcessing}
      />
      <MorningRewind />
      <section aria-labelledby="log-heading">
        <div className="log-head">
          <h2 id="log-heading">
            {week
              ? week === thisWeek
                ? "This week"
                : `Week of ${shelfLabel(week.start)}`
              : "Your memos"}
          </h2>
          {week && (
            <button
              type="button"
              className="link-btn week-clear"
              onClick={() => {
                setWeekKey(null);
                setOffset(0);
              }}
            >
              Show all weeks
            </button>
          )}
          <label className="filter">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Filter memos</span>
            <input
              type="search"
              placeholder="Filter memos"
              value={search}
              maxLength={200}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
            />
          </label>
        </div>
        <p className="sr-only" aria-live="polite">
          {search && memos.data
            ? `${visible.length} of ${all.length} memos match.`
            : ""}
        </p>
        <div className="log">
          {memos.isLoading ? (
            <p className="log-empty note" role="status">
              Loading memos…
            </p>
          ) : memos.error ? (
            <div className="log-empty">
              <p role="alert" className="error-text">
                {memos.error.message}
              </p>
              {memos.error.data?.code === "UNAUTHORIZED" ? (
                <Link className="btn" href="/login">
                  Unlock
                </Link>
              ) : (
                <button className="btn" onClick={() => void memos.refetch()}>
                  Try again
                </button>
              )}
            </div>
          ) : empty ? null : !visible.length ? (
            <div className="log-empty">
              <p role="status">
                {search ? `No memos match “${search}”.` : "No memos this week."}
              </p>
              <button
                className="link-btn"
                onClick={() => {
                  setSearch("");
                  setWeekKey(null);
                }}
              >
                Clear filter
              </button>
            </div>
          ) : (
            Array.from(groups, ([day, items]) => (
              <div className="memo-group" key={day}>
                <h3>{dayLabel(new Date(items[0]!.createdAt))}</h3>
                <ol>
                  {items.map((memo) => {
                    const card = (
                      <>
                        <span className="title">
                          {memo.title ??
                            (memo.status === "ready" ? "Untitled" : "New memo")}
                        </span>
                        <span className="row-meta mono">
                          <strong>
                            <span className="sr-only">Length </span>
                            {durationLabel(memo.durationMs)}
                          </strong>
                          <time dateTime={memo.createdAt}>
                            {new Date(memo.createdAt).toLocaleTimeString(
                              "en-US",
                              { hour: "numeric", minute: "2-digit" },
                            )}
                          </time>
                        </span>
                        {memo.status === "ready" ? (
                          <>
                            {memo.summary && (
                              <span className="summary">{memo.summary}</span>
                            )}
                            {"mood" in memo && memo.mood && (
                              <span className="note mood-label">
                                {memo.mood} · {memo.energy} energy
                              </span>
                            )}
                            {"pullQuote" in memo && memo.pullQuote && (
                              <span className="card-quote">
                                “{memo.pullQuote}”
                              </span>
                            )}
                            <span className="tags">
                              {memo.tags.slice(0, 3).map((tag, index) => (
                                <span className="chip" key={index}>
                                  {tag}
                                </span>
                              ))}
                            </span>
                          </>
                        ) : (
                          <span
                            className={
                              memo.status === "error"
                                ? "status error"
                                : "status"
                            }
                          >
                            {memo.status === "processing" && (
                              <Firefly size={25} motion="pulse" />
                            )}
                            {statusLabel[memo.status] ?? memo.status}
                          </span>
                        )}
                      </>
                    );
                    const className =
                      memo.status === "processing"
                        ? "log-row transcribing"
                        : "log-row";
                    return (
                      <li key={memo.id}>
                        {memo.id === processing?.id &&
                        !all.some((item) => item.id === memo.id) ? (
                          <div className={className}>{card}</div>
                        ) : (
                          <Link
                            className={className}
                            href={`/memos/${memo.id}`}
                            onMouseEnter={() =>
                              void utils.memos.byId.prefetch(
                                { id: memo.id },
                                { staleTime: 15_000 },
                              )
                            }
                            onFocus={() =>
                              void utils.memos.byId.prefetch(
                                { id: memo.id },
                                { staleTime: 15_000 },
                              )
                            }
                          >
                            {card}
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))
          )}
        </div>
        {(offset > 0 || memos.data?.hasMore) && (
          <nav className="pagination" aria-label="Memo pages">
            <button
              className="link-btn"
              disabled={!offset}
              onClick={() => setOffset((v) => Math.max(0, v - 50))}
            >
              ← Newer
            </button>
            <span className="mono dim">Page {offset / 50 + 1}</span>
            <button
              className="link-btn"
              disabled={!memos.data?.hasMore}
              onClick={() => setOffset((v) => v + 50)}
            >
              Older →
            </button>
          </nav>
        )}
      </section>
    </main>
  );
}
