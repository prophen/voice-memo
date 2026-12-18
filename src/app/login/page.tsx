import { Login } from "~/components/login";
import { requiredEnv, resourceId } from "~/lib/config";
export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const { mode } = await searchParams;
  let configurationError: string | null = null;
  try {
    requiredEnv("HARAKUMO_API_KEY");
    resourceId("HARAKUMO_DATABASE_ID");
    resourceId("HARAKUMO_BUCKET_ID");
    requiredEnv("OPENAI_API_KEY");
    resourceId("HARAKUMO_AUTH_POOL_ID");
  } catch {
    configurationError =
      "Sign-in is temporarily unavailable. Please try again shortly.";
  }
  return (
    <Login
      configurationError={configurationError}
      initialMode={Array.isArray(mode) ? mode[0] : mode}
    />
  );
}
