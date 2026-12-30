import "server-only";
import { accountPlan, plansEnabled } from "../services/plans";
import { purchaseInput, syncPurchase } from "../services/apple";
import { deleteAccount, deletionConfirmed } from "../services/account-deletion";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { actionKind } from "~/lib/memo";
import { createCaller } from "~/server/api/root";
import { getSession, SESSION_COOKIE } from "~/lib/session";
import { authAction } from "~/server/services/auth";
import { boundedBody } from "~/server/route-auth";
import { speechInput, speechResponse } from "./voice";
import { serveAudio } from "./audio";
import { createLiveSession, liveBodyLimit, liveInput } from "./live";
import {
  cloudRestricted,
  minorAgeBand,
  recordMinorAgeBand,
  requireCloudAccess,
} from "../services/age-access";

const login = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(8).max(256),
});
const emailOnly = login.pick({ email: true }).strict();
const code = z.string().regex(/^\d{6}$/);
const accountRoutes = {
  "/signup": {
    action: "signup",
    schema: login.extend({ cloudAge: z.literal("adult") }).strict(),
  },
  "/send-verification": { action: "send-verification", schema: emailOnly },
  "/verify-email": {
    action: "verify-email",
    schema: emailOnly.extend({ code }),
  },
  "/forgot-password": { action: "forgot-password", schema: emailOnly },
  "/reset-password": {
    action: "reset-password",
    schema: login.strict().extend({ code }),
  },
} as const;
const statuses: Partial<Record<TRPCError["code"], number>> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  PAYMENT_REQUIRED: 402,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  TOO_MANY_REQUESTS: 429,
  BAD_GATEWAY: 502,
};
function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
async function body(request: Request, limit = 8192) {
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new TRPCError({ code: "BAD_REQUEST", message: "Expected JSON." });
  try {
    return JSON.parse(
      new TextDecoder().decode(await boundedBody(request, limit)),
    ) as unknown;
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid or oversized JSON.",
    });
  }
}
async function accountRequest(
  path: keyof typeof accountRoutes,
  request: Request,
) {
  const { action, schema } = accountRoutes[path];
  const input: Record<string, unknown> = schema.parse(await body(request));
  delete input.cloudAge;
  try {
    // Only login can issue a native session, even if the provider returns a token.
    await authAction(action, input);
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    if (error.code === "TOO_MANY_REQUESTS") {
      const response = json(
        { error: "Too many attempts. Please wait before trying again." },
        429,
      );
      if (
        error.cause &&
        "retryAfter" in error.cause &&
        typeof error.cause.retryAfter === "number"
      )
        response.headers.set("Retry-After", String(error.cause.retryAfter));
      return response;
    }
    if (
      error.code !== "BAD_REQUEST" &&
      error.code !== "NOT_FOUND" &&
      error.code !== "CONFLICT"
    )
      return json(
        { error: "Account service unavailable. Please try again shortly." },
        502,
      );
    if (action === "reset-password")
      return json(
        { error: "Check your reset code or request a new one." },
        400,
      );
    if (action === "verify-email")
      return json(
        { error: "Check your verification code or request a new one." },
        400,
      );
    // Signup and code requests must not reveal whether an account exists.
  }
  return json({ ok: true });
}
/** Native-only transport: no cookie authentication, CORS, or browser token exposure. */
export async function serveMobile(request: Request) {
  try {
    if (request.headers.has("origin") || request.headers.has("sec-fetch-site"))
      return json(
        { error: "Use the web application to sign in from a browser." },
        403,
      );
    const { pathname, searchParams } = new URL(request.url);
    const path = pathname.replace(/^\/api\/mobile\/v1/, "");
    if (
      path === "/signup" ||
      path === "/verify-email" ||
      path === "/send-verification" ||
      path === "/forgot-password" ||
      path === "/reset-password"
    ) {
      if (request.method !== "POST") return json({ error: "Use POST." }, 405);
      if (searchParams.size)
        return json({ error: "Use the JSON body only." }, 400);
      return await accountRequest(path, request);
    }
    if (path === "/login" && request.method === "POST") {
      const { ageBand, ...input } = login
        .extend({ ageBand: minorAgeBand.optional() })
        .strict()
        .parse(await body(request));
      const { token } = await authAction("login", input);
      const user = token ? await getSession(token) : null;
      if (!user) return json({ error: "Please sign in again." }, 401);
      if (!user.verified)
        return json({ error: "Verify your email before signing in." }, 403);
      if (ageBand) await recordMinorAgeBand(user.id, ageBand);
      return json({
        token,
        user: {
          ...user,
          ...((await cloudRestricted(user.id))
            ? { cloudRestricted: true }
            : {}),
        },
      });
    }
    if (path === "/deletion-receipt") {
      if (request.method !== "POST") return json({ error: "Use POST." }, 405);
      if (searchParams.size)
        return json({ error: "Use the JSON body only." }, 400);
      const { owner, requestId } = z
        .strictObject({
          owner: z.string().min(1).max(512),
          requestId: z.uuidv4(),
        })
        .parse(await body(request));
      return json({ confirmed: await deletionConfirmed(owner, requestId) });
    }
    const match = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(
      request.headers.get("authorization") ?? "",
    );
    if (!match || match[1]!.length > 4096)
      return json({ error: "Please sign in again." }, 401);
    // Construct a fresh internal context. Never forward a caller's cookie.
    const headers = new Headers({ cookie: `${SESSION_COOKIE}=${match[1]}` });
    const caller = createCaller({ headers });
    if (path === "/session" && request.method === "GET")
      return json(await caller.auth.me());
    if (path === "/age-access") {
      const user = await caller.auth.me();
      if (request.method === "POST") {
        const { band } = z
          .strictObject({ band: minorAgeBand })
          .parse(await body(request));
        await recordMinorAgeBand(user.id, band);
        return json({ restricted: true });
      }
      if (request.method === "GET")
        return json({ restricted: user.cloudRestricted === true });
      return json({ error: "Use GET or POST." }, 405);
    }
    if (path === "/plan" && plansEnabled()) {
      const user = await caller.auth.me();
      await requireCloudAccess(user.id);
      if (request.method === "GET") return json(await accountPlan(user.id));
      if (request.method === "POST")
        return json(
          await syncPurchase(user.id, purchaseInput.parse(await body(request))),
        );
      return json({ error: "Use GET or POST." }, 405);
    }
    if (path === "/delete-account") {
      if (request.method !== "POST") return json({ error: "Use POST." }, 405);
      if (searchParams.size)
        return json({ error: "Use the JSON body only." }, 400);
      const user = await caller.auth.me();
      const { password, requestId } = login
        .pick({ password: true })
        .extend({ requestId: z.uuidv4().optional() })
        .strict()
        .parse(await body(request));
      return json(await deleteAccount(user, password, requestId));
    }
    if (path === "/logout" && request.method === "POST")
      return json(await caller.auth.logout());
    if (path === "/live" && request.method === "POST") {
      const user = await caller.auth.me();
      await requireCloudAccess(user.id);
      const input = liveInput
        .strict()
        .parse(await body(request, liveBodyLimit));
      return json(await createLiveSession(user.id, input, request.signal), 201);
    }
    if (path === "/memos" && request.method === "GET") {
      const offset = z.coerce
        .number()
        .int()
        .min(0)
        .parse(searchParams.get("offset") ?? 0);
      const from = searchParams.get("from");
      const to = searchParams.get("to");
      if ((from === null) !== (to === null))
        return json({ error: "Provide both from and to." }, 400);
      return json(
        await caller.memos.list({
          offset,
          search: searchParams.get("search") ?? undefined,
          range: from !== null && to !== null ? { from, to } : undefined,
        }),
      );
    }
    if (path === "/memos/timeline" && request.method === "GET")
      return json(await caller.memos.timeline());
    if (path === "/memos/ask" && request.method === "POST") {
      // Six 2k questions + 4k answers, current question and UUIDs, even JSON-escaped.
      const input = await body(request, 256 * 1024);
      return json(
        await caller.memos.ask(input as Parameters<typeof caller.memos.ask>[0]),
      );
    }
    if (path === "/speech" && request.method === "POST") {
      const user = await caller.auth.me();
      await requireCloudAccess(user.id);
      const input = speechInput.strict().parse(await body(request, 20000));
      return await speechResponse(user.id, input);
    }
    if (path === "/memos/digest" && request.method === "POST") {
      const input = await body(request);
      return json(
        await caller.memos.digest(
          input as Parameters<typeof caller.memos.digest>[0],
        ),
      );
    }
    if (path === "/uploads" && request.method === "POST") {
      // The existing procedure validates the complete input and enforces ownership.
      const input = await body(request);
      return json(
        await caller.memos.presignUpload(
          input as Parameters<typeof caller.memos.presignUpload>[0],
        ),
      );
    }
    const draft = /^\/memos\/([^/]+)\/drafts\/([^/]+)$/.exec(path);
    if (draft && request.method === "DELETE")
      return json(
        await caller.memos.deleteDraft({ id: draft[1]!, draftId: draft[2]! }),
      );
    const memo =
      /^\/memos\/([^/]+)(\/confirm|\/audio|\/discard|\/reminder|\/share|\/email|\/delete|\/drafts)?$/.exec(
        path,
      );
    if (memo) {
      const id = z.string().uuid().parse(memo[1]);
      if (!memo[2] && request.method === "GET")
        return json(await caller.memos.byId({ id }));
      if (memo[2] === "/drafts" && request.method === "POST") {
        const input = z
          .object({
            kind: actionKind,
            requestId: z.string().uuid().toLowerCase(),
          })
          .strict()
          .parse(await body(request));
        return json(await caller.memos.turnInto({ id, ...input }));
      }
      if (memo[2] === "/delete" && request.method === "POST")
        return json(await caller.memos.delete({ id }));
      if (memo[2] === "/email" && request.method === "POST") {
        const input = (await body(request)) as Parameters<
          typeof caller.memos.email
        >[0];
        return json(await caller.memos.email({ ...input, id }));
      }
      if (memo[2] === "/share" && request.method === "POST") {
        const { enabled } = z
          .object({ enabled: z.boolean() })
          .strict()
          .parse(await body(request));
        return json(await caller.memos.share({ id, enabled }));
      }
      if (memo[2] === "/reminder" && request.method === "POST")
        return json(await caller.memos.reminder({ id }));
      if (memo[2] === "/discard" && request.method === "POST")
        return json(await caller.memos.discardUpload({ id }));
      if (memo[2] === "/confirm" && request.method === "POST")
        return json(await caller.memos.confirmUpload({ memoId: id }));
      if (memo[2] === "/audio" && request.method === "GET") {
        if (request.headers.has("range"))
          headers.set("range", request.headers.get("range")!);
        return serveAudio(new Request(request.url, { headers }), id);
      }
    }
    return json(
      { error: "Unknown mobile endpoint or unsupported method." },
      404,
    );
  } catch (error) {
    if (error instanceof z.ZodError)
      return json({ error: "Check the request fields." }, 400);
    if (error instanceof TRPCError) {
      const status = statuses[error.code] ?? 500;
      return json(
        { error: status === 500 ? "Please try again shortly." : error.message },
        status,
      );
    }
    return json(
      { error: "Service unavailable. Please try again shortly." },
      503,
    );
  }
}
