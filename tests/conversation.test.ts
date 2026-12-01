import { expect, it } from "vitest";
import { conversationHistory } from "../src/lib/conversation";
it("bounds follow-up history and accepts older clients without it", () => {
  expect(conversationHistory.parse(undefined)).toEqual([]);
  const turn = { question: "What about it?", answer: "The demo." };
  expect(conversationHistory.safeParse(Array(7).fill(turn)).success).toBe(false);
  expect(conversationHistory.safeParse([{ ...turn, answer: "a".repeat(4001) }]).success).toBe(false);
});

it("removes deleted memo history and follow-ups that could repeat it", async () => {
  const { currentConversationHistory } = await import("../src/lib/conversation");
  const current = { question: "My plan?", answer: "Current plan.", sourceIds: ["current"] };
  const deleted = { question: "Old plan?", answer: "Deleted details.", sourceIds: ["deleted"] };
  const followUp = { ...current, question: "Compare those plans." };
  expect(currentConversationHistory([current, deleted, followUp], new Set(["current"]))).toEqual([current]);
  expect(currentConversationHistory([current], new Set(["current"]))).toEqual([current]);
  expect(currentConversationHistory([{ question: "Old?", answer: "Untracked answer." }, current], new Set(["current"]))).toEqual([]);
});
