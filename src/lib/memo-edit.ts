import { z } from "zod";

export const MAX_MEMO_TEXT = 100_000;
export const MAX_SPELLCHECK_TEXT = 20_000;
export const memoText = z
  .string()
  .max(MAX_MEMO_TEXT)
  .refine((text) => text.trim().length > 0, "Text cannot be empty.");
export const memoTextField = z.enum(["transcript", "summary"]);
