import { AsyncLocalStorage } from "node:async_hooks";
export type RuntimeEnv = Readonly<Record<string, string | undefined>>;
// A worker isolate handles overlapping requests. Never copy bindings into a
// mutable global or process.env: each async request retains its own environment.
const requestEnvironment = new AsyncLocalStorage<RuntimeEnv>();
export function withRuntimeEnv<T>(env: RuntimeEnv, run: () => T): T {
  return requestEnvironment.run(env, run);
}
export function runtimeEnv(name: string): string | undefined {
  const scoped = requestEnvironment.getStore();
  return scoped ? scoped[name] : process.env[name];
}
