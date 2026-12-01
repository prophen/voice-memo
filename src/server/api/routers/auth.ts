import { logFailure } from "~/server/diagnostics";
import { z } from "zod";
import { readSessionCookie, sessionCookie } from "~/lib/session";
import { authAction } from "~/server/services/auth";
import { createTRPCRouter, publicProcedure, protectedProcedure } from "../trpc";
const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
const password = z.string().min(8).max(256);
export const authRouter = createTRPCRouter({
  submit: publicProcedure
    .input(
      z.discriminatedUnion("action", [
        z.object({ action: z.literal("login"), email, password }),
        z.object({ action: z.literal("signup"), email, password }),
        z.object({ action: z.literal("send-verification"), email }),
        z.object({
          action: z.literal("verify-email"),
          email,
          code: z.string().regex(/^\d{6}$/),
        }),
        z.object({ action: z.literal("forgot-password"), email }),
        z.object({
          action: z.literal("reset-password"),
          email,
          password,
          code: z.string().regex(/^\d{6}$/),
        }),
      ]),
    )
    .mutation(async ({ input, ctx }) => {
      const result = await authAction(input.action, input);
      if (result.token)
        ctx.responseHeaders?.append("set-cookie", sessionCookie(result.token));
      return { ok: true };
    }),
  logout: publicProcedure.mutation(async ({ ctx }) => {
    const token = readSessionCookie(ctx.headers.get("cookie"));
    // Revoke copied tokens as well as clearing this browser's cookie.
    if (token) {
      try {
        await authAction("logout", { token, everywhere: true });
      } catch (error) {
        logFailure("logout-revocation", error);
      }
    }
    ctx.responseHeaders?.append("set-cookie", sessionCookie("", true));
    return { ok: true };
  }),
  me: protectedProcedure.query(({ ctx }) => ctx.user),
});
