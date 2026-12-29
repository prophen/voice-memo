import "server-only";
import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from "obscenity";
import { query } from "../db";
import { TRPCError } from "@trpc/server";
import { resourceId } from "~/lib/config";
import { getHarakumo } from "../harakumo";
import type { MemoRow } from "./memos";

const profanity = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});
const threats =
  /\b(?:kill yourself|(?:i will|i['’]ll|i am going to|i['’]m going to) (?:kill|shoot|stab|hurt) you)\b/iu;

// Also screen reads so previously shared links follow the current rules.
export function objectionable(
  memo: Pick<MemoRow, "title" | "summary" | "pull_quote" | "transcript">,
) {
  const text = [memo.title, memo.summary, memo.pull_quote, memo.transcript]
    .join("\n")
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/gu, " ");
  return threats.test(text) || profanity.hasMatch(text);
}

export async function sharedMemo(token: string) {
  const [memo] = await query<{
    title: string;
    summary: string;
    transcript: string;
    pull_quote: string | null;
  }>(
    "SELECT title, summary, transcript, pull_quote FROM memos WHERE share_token = ? AND status = 'ready' AND NOT EXISTS (SELECT 1 FROM account_age_access a WHERE a.owner_id=memos.owner_id)",
    [token],
  );
  return memo && !objectionable(memo) ? memo : null;
}

export async function reportMemo(token: string, reason: string) {
  // Claim delivery once per live link and category. Allow retry after a
  // crashed request, without exposing whether someone else reported it.
  const [report] = await query<{ id: string }>(
    `INSERT INTO memo_reports(id,memo_id,link,reason)
     SELECT ?,id,share_token,? FROM memos WHERE share_token=? AND status='ready' AND NOT EXISTS (SELECT 1 FROM account_age_access a WHERE a.owner_id=memos.owner_id)
     ON CONFLICT(memo_id,link,reason) DO UPDATE SET reported_at=unixepoch()
       WHERE notified=0 AND reported_at < unixepoch()-300
     RETURNING id`,
    [crypto.randomUUID(), reason, token],
  );
  if (!report) {
    if (!(await sharedMemo(token)))
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "This link is unavailable.",
      });
    return;
  }
  // Keep anonymous send reservations independent of link rotation, memo
  // deletion and account deletion. Only the previous hour counts.
  const cutoff = new Date(Date.now() - 3600_000).toISOString();
  await query(
    "DELETE FROM memo_emails WHERE owner_id='system:reports' AND created_at<=?",
    [cutoff],
  );
  const reserved = await query(
    `INSERT INTO memo_emails(id, owner_id, memo_id, created_at)
     SELECT ?, 'system:reports', 'system:reports', ?
     WHERE (SELECT COUNT(*) FROM memo_emails WHERE owner_id='system:reports' AND created_at>?) < 60
     RETURNING id`,
    [crypto.randomUUID(), new Date().toISOString(), cutoff],
  );
  if (!reserved.length) {
    await query("UPDATE memo_reports SET reported_at=0 WHERE id=?", [
      report.id,
    ]);
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message:
        "Report recorded. Email notifications are busy. Please email support directly for urgent concerns.",
    });
  }
  try {
    const result = await getHarakumo().mail.send({
      projectId: resourceId("HARAKUMO_PROJECT_ID"),
      to: "nikema@mail.grokbot.com",
      subject: `Thoughtjar public memo report — ${reason}`,
      text: [
        `Case ${report.id}`,
        reason,
        `https://thoughtjar.app/share/${token}`,
        "Review promptly. Use the case ID in the public moderation runbook to remove the link or block the publisher.",
      ].join("\n"),
    });
    if (result.message.status !== "sent") throw new Error("Delivery failed");
  } catch {
    await query("UPDATE memo_reports SET reported_at=0 WHERE id=?", [
      report.id,
    ]);
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "Delivery failed. Please retry or email support.",
    });
  }
  await query("UPDATE memo_reports SET notified=1 WHERE id=?", [report.id]);
}
