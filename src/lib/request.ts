export function allowedMutation(request: Request): boolean {
  if (request.headers.get("x-voice-memo") !== "1") return false;
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser callers still need the custom header/session.
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
