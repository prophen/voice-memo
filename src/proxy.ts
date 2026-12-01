import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "~/lib/session";
export async function proxy(request: NextRequest) {
  try {
    if (await verifySession(request.cookies.get(SESSION_COOKIE)?.value))
      return NextResponse.next();
  } catch {
    /* Missing configuration must never grant access. */
  }
  return NextResponse.redirect(new URL("/login", request.url));
}
export const config = { matcher: ["/", "/memos/:path*"] };
