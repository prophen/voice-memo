import { expect, it } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { api } from "../src/trpc/react";
import { forgetDeletedMemo } from "../src/trpc/deleted-memo";

it("removes deleted notes from every cached list even when refreshing fails", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const keys = [
    getQueryKey(api.memos.list, { offset: 0 }, "query"),
    getQueryKey(api.memos.list, { search: "plan", offset: 50 }, "query"),
    getQueryKey(
      api.memos.list,
      {
        range: {
          from: "2026-11-23T00:00:00.000Z",
          to: "2026-11-30T00:00:00.000Z",
        },
      },
      "query",
    ),
  ];
  const data = { memos: [{ id: "deleted" }, { id: "kept" }], hasMore: true };
  for (const key of keys) client.setQueryData(key, data);
  const timeline = getQueryKey(api.memos.timeline, undefined, "query");
  const detail = getQueryKey(api.memos.byId, { id: "deleted" }, "query");
  const otherDetail = getQueryKey(api.memos.byId, { id: "kept" }, "query");
  const playback = getQueryKey(
    api.memos.playbackUrl,
    { id: "deleted" },
    "query",
  );
  const story = getQueryKey(
    api.stories.state,
    { memoId: "deleted", projectId: "project" },
    "query",
  );
  const digest = getQueryKey(api.memos.digest, undefined, "query");
  client.setQueryData(timeline, data.memos);
  for (const key of [detail, otherDetail, playback, digest, story])
    client.setQueryData(key, { cached: true });
  const observer = new QueryObserver(client, {
    queryKey: keys[0]!,
    queryFn: async () => {
      throw new Error("offline");
    },
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  await forgetDeletedMemo(client, "deleted");
  expect(observer.getCurrentResult().isError).toBe(true);
  for (const key of keys)
    expect(client.getQueryData(key)).toEqual({
      memos: [{ id: "kept" }],
      hasMore: true,
    });
  expect(client.getQueryData(timeline)).toEqual([{ id: "kept" }]);
  for (const key of [detail, playback, digest, story])
    expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryData(otherDetail)).toEqual({ cached: true });
  unsubscribe();
  client.clear();
});

it("cancels an older list response before it can put a deleted note back", async () => {
  const client = new QueryClient();
  const key = getQueryKey(api.memos.list, undefined, "query");
  const data = { memos: [{ id: "deleted" }], hasMore: false };
  client.setQueryData(key, data);
  let resolve!: (value: typeof data) => void;
  const pending = client
    .fetchQuery({
      queryKey: key,
      queryFn: () =>
        new Promise<typeof data>((done) => {
          resolve = done;
        }),
    })
    .catch(() => undefined);
  await forgetDeletedMemo(client, "deleted");
  resolve(data);
  await pending;
  expect(client.getQueryData(key)).toEqual({ memos: [], hasMore: false });
  client.clear();
});
