import { createCallerFactory, createTRPCRouter } from "./trpc";
import { authRouter } from "./routers/auth";
import { memosRouter } from "./routers/memos";
export const appRouter = createTRPCRouter({
  auth: authRouter,
  memos: memosRouter,
});
export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
