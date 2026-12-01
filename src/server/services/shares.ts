import "server-only";
import { query } from "../db";
export async function sharedMemo(token: string) {
  const [memo] = await query<{
    title: string;
    summary: string;
    transcript: string;
    pull_quote: string | null;
  }>(
    "SELECT title, summary, transcript, pull_quote FROM memos WHERE share_token = ? AND status = 'ready'",
    [token],
  );
  return memo ?? null;
}
