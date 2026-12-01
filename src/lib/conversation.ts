import { z } from "zod";
export const conversationHistory = z.array(z.object({
  question: z.string().trim().min(1).max(2000),
  answer: z.string().min(1).max(4000),
  sourceIds: z.array(z.string()).max(20).optional(),
})).max(6).default([]);
export type ConversationTurn = z.infer<typeof conversationHistory>[number];


// Drop the dependent tail too: later follow-ups can repeat an earlier answer.
export function currentConversationHistory(
  history: ConversationTurn[],
  sourceIds: ReadonlySet<string>,
) {
  const stale = history.findIndex((turn) =>
    !turn.sourceIds?.length || turn.sourceIds.some((id) => !sourceIds.has(id)),
  );
  return stale < 0 ? history : history.slice(0, stale);
}

export const MEMO_DELETING_EVENT = "thoughtjar:memo-deleting";
