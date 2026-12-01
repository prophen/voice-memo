import { runtimeEnv } from "~/server/runtime";
import { authCredential, resourceId } from "./config";
export const SESSION_COOKIE = "memo_account";
export const SESSION_SECONDS = 60 * 60 * 24 * 7;
export type SessionUser = { id: string; email: string; verified: boolean };
// Remote verification also checks account deletion and token revocation.
export async function getSession(
  token: string | undefined,
): Promise<SessionUser | null> {
  if (!token || token.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    return null;
  const response = await fetch(
    `https://harakumo.com/api/auth-pools/${resourceId("HARAKUMO_AUTH_POOL_ID")}/verify`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${authCredential()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ token }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) return null;
  const data = (await response.json()) as {
    valid?: boolean;
    claims?: { sub?: unknown; email?: unknown; email_verified?: unknown };
  };
  const claims = data.claims;
  if (
    !data.valid ||
    !claims ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    typeof claims.email !== "string"
  )
    return null;
  return {
    id: claims.sub,
    email: claims.email,
    verified: claims.email_verified === true,
  };
}
export async function verifySession(token: string | undefined) {
  return (await getSession(token))?.verified === true;
}
export function sessionCookie(token: string, clear = false) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${clear ? 0 : SESSION_SECONDS}${runtimeEnv("NODE_ENV") === "production" ? "; Secure" : ""}`;
}
export function readSessionCookie(header: string | null) {
  return header
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
}
