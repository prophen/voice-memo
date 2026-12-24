import "server-only";
import { TRPCError } from "@trpc/server";
import { authCredential, resourceId } from "~/lib/config";
import { z } from "zod";
const resultSchema = z.object({
  token: z
    .string()
    .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/)
    .max(4096)
    .optional(),
});
export async function authAction(
  action: string,
  input: Record<string, unknown>,
) {
  const response = await fetch(
    `https://harakumo.com/api/auth-pools/${resourceId("HARAKUMO_AUTH_POOL_ID")}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${authCredential()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...input, action }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) {
    if (response.status === 429) {
      const retry = response.headers.get("Retry-After");
      const seconds =
        retry && /^\d+$/.test(retry)
          ? Number(retry)
          : Math.ceil((Date.parse(retry ?? "") - Date.now()) / 1000);
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Too many attempts. Please wait before trying again.",
        cause:
          Number.isSafeInteger(seconds) && seconds > 0
            ? { retryAfter: seconds }
            : undefined,
      });
    }
    if (action === "forgot-password" || action === "send-verification") {
      if (response.status === 400 || response.status === 404) return {};
    }
    const failure = await response.json().catch(() => ({})) as { code?: unknown };
    if (action === "login" && failure.code === "invalid_credentials") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The email or password was not recognized. Check your saved password, or use Reset password.",
      });
    }
    if (response.status === 403 || response.status >= 500 || failure.code === "scope_missing") {
      // Never log credentials, tokens, email addresses, or raw provider messages.
      console.error("Authentication service rejected request", { status: response.status });
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: "Sign-in is temporarily unavailable. Please try again shortly.",
      });
    }
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "That request could not be completed. Check your details or verification code and try again.",
    });
  }
  const result: unknown = await response.json();
  if (action === "delete-account") {
    z.object({ deleted: z.literal(true) }).parse(result);
    return {};
  }
  return resultSchema.parse(result);
}
