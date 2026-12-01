// One Hobby container: overlapping requests share work. Completed requests must
// still check durable storage; this map is not a persistence or recovery queue.
export function singleFlight<T>() {
  const pending = new Map<string, Promise<T>>();
  return (key: string, run: () => Promise<T>): Promise<T> => {
    const existing = pending.get(key);
    if (existing) return existing;
    const result = Promise.resolve()
      .then(run)
      .finally(() => {
        if (pending.get(key) === result) pending.delete(key);
      });
    pending.set(key, result);
    return result;
  };
}
