import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySession } from "~/lib/session";
import { Shell } from "~/components/shell";
import { MemoLibrary } from "~/components/memo-library";
import { Landing } from "~/components/landing";
export const dynamic = "force-dynamic";
// Signed in: your library. Signed out: the landing page.
export default async function HomePage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  let signedIn = false;
  try {
    signedIn = await verifySession(token);
  } catch {
    /* Missing configuration must never grant access. */
  }
  return signedIn ? (
    <Shell>
      <MemoLibrary />
    </Shell>
  ) : (
    <Landing />
  );
}
