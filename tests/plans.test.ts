import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  accountPlan,
  requirePlus,
  reserveAllowance,
} from "~/server/services/plans";
import { syncPurchase } from "~/server/services/apple";

let db: DatabaseSync;
vi.mock("~/server/db", () => ({
  query: async (sql: string, args: string[]) => db.prepare(sql).all(...args),
}));
vi.mock("jose", async (importOriginal) => ({
  ...(await importOriginal<typeof import("jose")>()),
  importPKCS8: async () =>
    (
      await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign"],
      )
    ).privateKey,
}));

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE account_deletions(owner_id TEXT PRIMARY KEY)");
  db.exec(readFileSync("migrations/015_plans.sql", "utf8"));
  vi.stubEnv("THOUGHTJAR_PLANS", "1");
  for (const name of [
    "APPLE_IAP_PRIVATE_KEY",
    "APPLE_IAP_KEY_ID",
    "APPLE_IAP_ISSUER_ID",
  ])
    vi.stubEnv(name, "synthetic");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reserves the last minute once and never refunds into the next month", async () => {
  await reserveAllowance("a", "audio_ms", 29 * 60000);
  const results = await Promise.allSettled(
    [1, 2].map(() => reserveAllowance("a", "audio_ms", 60000)),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const success = results.find((r) => r.status === "fulfilled")!;
  db.function("strftime", { varargs: true }, () => "2099-01");
  await reserveAllowance("a", "audio_ms", 2000);
  await success.value?.();
  expect((await accountPlan("a")).usedMilliseconds).toBe(2000);
  await expect(requirePlus("a")).rejects.toMatchObject({
    code: "PRECONDITION_FAILED",
  });
});

it("binds Apple transactions to the purchasing account and honors revocations and renewals", async () => {
  const { accountToken } = await accountPlan("a");
  db.exec("INSERT INTO account_deletions VALUES ('a')");
  db.exec("DELETE FROM account_deletions");
  expect((await accountPlan("a")).accountToken).toBe(accountToken);
  const now = Date.now();
  const input = { transactionId: "100", environment: "Production" } as const;
  const payload = {
    ...input,
    appAccountToken: accountToken,
    productId: "app.thoughtjar.ios.plus.monthly",
    bundleId: "app.thoughtjar.ios",
    purchaseDate: now - 1000,
    signedDate: now,
    expiresDate: now + 100000,
  };
  const apple = vi.fn();
  vi.stubGlobal("fetch", apple);
  function respond(info: object) {
    const encoded = Buffer.from(JSON.stringify(info)).toString("base64url");
    apple.mockResolvedValueOnce(
      Response.json({
        signedTransactionInfo: "header." + encoded + ".signature",
      }),
    );
  }
  await expect(
    syncPurchase("a", { ...input, environment: "Sandbox" }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(apple).not.toHaveBeenCalled();
  respond(payload);
  await expect(syncPurchase("b", input)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  respond(payload);
  expect((await syncPurchase("a", input)).plus).toBe(true);
  expect(apple.mock.calls[0]?.[0]).toBe(
    "https://api.storekit.apple.com/inApps/v1/transactions/100",
  );
  await reserveAllowance("a", "audio_ms", 300 * 60000);
  await expect(reserveAllowance("a", "audio_ms", 1)).rejects.toMatchObject({
    code: "TOO_MANY_REQUESTS",
  });
  respond({ ...payload, revocationDate: now, signedDate: now + 1 });
  expect((await syncPurchase("a", input)).plus).toBe(false);
  respond(payload);
  expect((await syncPurchase("a", input)).plus).toBe(false);
  respond({ ...payload, transactionId: "101", purchaseDate: now });
  expect(
    (await syncPurchase("a", { ...input, transactionId: "101" })).plus,
  ).toBe(true);
  db.exec("UPDATE account_plans SET expires_at=1");
  expect((await accountPlan("a")).plus).toBe(false);
});
