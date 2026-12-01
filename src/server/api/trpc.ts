import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { readSessionCookie, getSession } from "~/lib/session";
export const createTRPCContext = async (opts: {
  headers: Headers;
  responseHeaders?: Headers;
}) => ({ ...opts });
const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      message:
        error.code === "INTERNAL_SERVER_ERROR"
          ? "We could not complete that request. Please try again shortly."
          : shape.message,
      data: { ...shape.data, stack: undefined },
    };
  },
});
export const createCallerFactory = t.createCallerFactory;
export const createTRPCRouter = t.router;
export const publicProcedure = t.procedure;
export const protectedProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const user = await getSession(readSessionCookie(ctx.headers.get("cookie")));
  if (!user)
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Please sign in again.",
    });
  if (!user.verified)
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Verify your email before opening your memos.",
    });
  return next({ ctx: { ...ctx, user } });
});
