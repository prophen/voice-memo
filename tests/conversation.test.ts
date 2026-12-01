import { expect, it } from "vitest";
import { conversationHistory } from "../src/lib/conversation";
it("bounds follow-up history and accepts older clients without it", () => {
  expect(conversationHistory.parse(undefined)).toEqual([]);
  const turn = { question: "What about it?", answer: "The demo." };
  expect(conversationHistory.safeParse(Array(7).fill(turn)).success).toBe(false);
  expect(conversationHistory.safeParse([{ ...turn, answer: "a".repeat(4001) }]).success).toBe(false);
});
