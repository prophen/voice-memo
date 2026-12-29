import "server-only";
import { getSession, readSessionCookie } from "~/lib/session";
import { allowedMutation } from "~/lib/request";
import { cloudRestricted } from "./services/age-access";
export async function routeUser(request: Request) {
  if (request.method !== "GET" && !allowedMutation(request)) return null;
  const user = await getSession(
    readSessionCookie(request.headers.get("cookie")),
  );
  return user?.verified && !(await cloudRestricted(user.id)) ? user : null;
}
export async function boundedBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Empty request");
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new Error("Request is too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
