import { runtimeEnv } from "~/server/runtime";
// Validate at request time: Harakumo injects secrets at deploy/runtime, not in source.
export function requiredEnv(name: string): string {
  const value = runtimeEnv(name);
  if (!value?.trim())
    throw new Error(
      `Missing ${name}. Configure the server environment and redeploy.`,
    );
  return value;
}
export function resourceId(name: string): number {
  const value = Number(requiredEnv(name));
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive numeric resource ID.`);
  return value;
}
export function sessionSecret(): string {
  const value = requiredEnv("APP_SESSION_SECRET");
  if (value.length < 32)
    throw new Error("APP_SESSION_SECRET must contain at least 32 characters.");
  return value;
}

// Prefer the pool-scoped credential; older local setups can use their API key.
export function authCredential(): string {
  return runtimeEnv("HARAKUMO_AUTH_CLIENT_SECRET")?.trim() || requiredEnv("HARAKUMO_API_KEY");
}
