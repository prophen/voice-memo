import type { QueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { api, type RouterOutputs } from "./react";

// Invalidation alone retains old data when the next request fails. Remove the
// deleted memo first, including inactive search/week/page results.
export async function forgetDeletedMemo(client: QueryClient, id: string) {
  const list = getQueryKey(api.memos.list);
  const timeline = getQueryKey(api.memos.timeline);
  const detail = getQueryKey(api.memos.byId, { id }, "query");
  const playback = getQueryKey(api.memos.playbackUrl, { id }, "query");
  const stories = getQueryKey(api.stories.state, { memoId: id }, "query");
  const digest = getQueryKey(api.memos.digest);
  // An older response must not restore data after we remove it.
  await Promise.all(
    [list, timeline, detail, playback, digest, stories].map((queryKey) =>
      client.cancelQueries({ queryKey }),
    ),
  );
  client.setQueriesData<RouterOutputs["memos"]["list"]>(
    { queryKey: list },
    (data) =>
      data && { ...data, memos: data.memos.filter((memo) => memo.id !== id) },
  );
  client.setQueriesData<RouterOutputs["memos"]["timeline"]>(
    { queryKey: timeline },
    (data) => data?.filter((memo) => memo.id !== id),
  );
  // setQueryData(undefined) does not clear an existing query.
  for (const queryKey of [detail, playback, digest, stories]) {
    client.removeQueries({ queryKey });
  }
  await Promise.all(
    [list, timeline].map((queryKey) => client.invalidateQueries({ queryKey })),
  );
}
