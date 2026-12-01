import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import assert from "node:assert/strict";
// Tests HTTP boundaries against the production build using synthetic secrets.
// No provider endpoints are called and nothing is written into .env files.
const portServer = createServer();
portServer.listen(0, "127.0.0.1");
await once(portServer, "listening");
const address = portServer.address();
assert(address && typeof address !== "string");
const port = address.port;
await new Promise<void>((resolve, reject) =>
  portServer.close((error) => (error ? reject(error) : resolve())),
);
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    String(port),
  ],
  {
    env: {
      ...process.env,
      NODE_ENV: "production",
      HARAKUMO_AUTH_POOL_ID: "21",
      APP_SESSION_SECRET: randomBytes(32).toString("hex"),
      HARAKUMO_API_KEY: "synthetic-smoke-test-only",
      HARAKUMO_DATABASE_ID: "1",
      HARAKUMO_BUCKET_ID: "1",
      OPENAI_API_KEY: "synthetic-smoke-test-only",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let logs = "";
try {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Server startup timed out.")),
      20_000,
    );
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timeout);
      reject(new Error("Server exited during startup."));
    });
    child.stdout.on("data", (chunk: Buffer) => {
      logs += chunk.toString();
      if (logs.includes("Ready in")) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      logs += chunk.toString();
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const post = (
    path: string,
    data: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetch(`${base}/api/trpc/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-voice-memo": "1",
        origin: base,
        ...headers,
      },
      body: JSON.stringify({ json: data }),
      redirect: "manual",
    });
  assert.equal((await fetch(base, { redirect: "manual" })).status, 200);
  assert.equal((await fetch(`${base}/settings`, { redirect: "manual" })).status, 307);
  assert.equal((await fetch(`${base}/api/trpc/auth.me`)).status, 401);
  const loginPage = await fetch(`${base}/login`);
  assert.equal(loginPage.status, 200);
  assert((await loginPage.text()).includes("private to your account"));
  assert.equal(
    (
      await post("auth.submit", {
        action: "login",
        email: "invalid",
        password: "short",
      })
    ).status,
    400,
  );
  assert.equal((await post("auth.submit", {}, { origin: "null" })).status, 403);
  assert.equal(
    (await post("auth.submit", {}, { "x-voice-memo": "" })).status,
    403,
  );
  assert.equal(
    (
      await fetch(`${base}/settings`, {
        headers: { cookie: "memo_session=legacy.passcode.cookie" },
        redirect: "manual",
      })
    ).status,
    307,
  );
  assert.equal(
    (await fetch(`${base}/api/audio/ac8e387f-fb89-4a4e-94e0-12c53658c953`))
      .status,
    401,
  );
  assert.equal(
    (
      await fetch(`${base}/api/voice`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-voice-memo": "1",
          origin: base,
        },
        body: JSON.stringify({ text: "test" }),
      })
    ).status,
    401,
  );
  assert.equal((await fetch(`${base}/share/not-a-token`)).status, 404);
  for (const [path, input] of [
    ["memos.delete", { id: "ac8e387f-fb89-4a4e-94e0-12c53658c953" }],
    [
      "memos.deleteDraft",
      {
        id: "ac8e387f-fb89-4a4e-94e0-12c53658c953",
        draftId: "ac8e387f-fb89-4a4e-94e0-12c53658c953",
      },
    ],
    ["memos.ask", { question: "demo?", timezone: "UTC" }],
    [
      "memos.share",
      { id: "ac8e387f-fb89-4a4e-94e0-12c53658c953", enabled: true },
    ],
  ] as const)
    assert.equal((await post(path, input)).status, 401);
  const cookie = "";
  const logout = await post("auth.logout", undefined, { cookie });
  assert.equal(logout.status, 200);
  assert(logout.headers.get("set-cookie")?.includes("Max-Age=0"));
  assert.equal((await fetch(base, { redirect: "manual" })).status, 200);
  assert.equal((await fetch(`${base}/settings`, { redirect: "manual" })).status, 307);
  console.log(
    "Production HTTP smoke passed: page gate, account form, invalid inputs, origin checks, legacy-cookie rejection, and logout cookie clearing.",
  );
} finally {
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
}
