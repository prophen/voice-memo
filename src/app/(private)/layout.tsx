import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession } from "~/lib/session";
import { Shell } from "~/components/shell";
import { PipProvider } from "~/components/pip/pip-provider";
export const dynamic = "force-dynamic";
export default async function PrivateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await verifySession(token))) redirect("/login");
  return (
    <PipProvider>
      <Shell>{children}</Shell>
    </PipProvider>
  );
}
