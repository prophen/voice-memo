import { z } from "zod";
export const conversationHistory = z.array(z.object({
  question: z.string().trim().min(1).max(2000),
  answer: z.string().min(1).max(4000),
})).max(6).default([]);
export type ConversationTurn = z.infer<typeof conversationHistory>[number];

