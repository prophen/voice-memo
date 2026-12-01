export type SqlParam = string | number | null;
export type SqlExecutor = (
  sql: string,
  params: SqlParam[],
) => Promise<{ results: unknown[] }>;
// SQL is supplied only by application code. Values always travel separately.
export function createQuery(execute: SqlExecutor) {
  return async function query<T>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T[]> {
    const { results } = await execute(sql, params);
    return results as T[];
  };
}
