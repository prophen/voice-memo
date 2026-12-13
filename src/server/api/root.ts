import { storiesRouter } from "./routers/stories";
import { createCallerFactory, createTRPCRouter } from "./trpc";
import { authRouter } from "./routers/auth";
import { memosRouter } from "./routers/memos";
export const appRouter = createTRPCRouter({
  auth: authRouter,
  stories: storiesRouter,
  memos: memosRouter,
});
export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
