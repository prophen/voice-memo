import { allowedMutation } from "~/lib/request";
import { logFailure } from "~/server/diagnostics";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "~/server/api/root";
import { createTRPCContext } from "~/server/api/trpc";
export async function handleTRPC(req: Request) {
  // A custom header makes cross-origin browser mutations require a preflight;
  // this API never grants CORS. Also reject explicit cross-origin requests.
  if (req.method === "POST" && !allowedMutation(req))
    return new Response("Forbidden", { status: 403 });
  const responseHeaders = new Headers({ "Cache-Control": "private, no-store" });
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    onError: ({ error, path }) => {
      if (error.code === "INTERNAL_SERVER_ERROR")
        logFailure(path ?? "trpc", error.cause ?? error);
    },
    createContext: () =>
      createTRPCContext({ headers: req.headers, responseHeaders }),
    responseMeta: () => ({ headers: responseHeaders }),
  });
}
