import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { reserveModelOperation } from "../src/server/services/model-usage";

const db = new DatabaseSync(":memory:");
vi.mock("~/server/db", () => ({
  query: (sql: string, params: string[]) => db.prepare(sql).all(...params),
}));

it("enforces a shared daily allowance per account and renews it the next day", async () => {
  db.exec(readFileSync("migrations/004_model_usage.sql", "utf8"));
  db.exec(
    "CREATE TABLE IF NOT EXISTS account_deletions(owner_id TEXT PRIMARY KEY, requested_at INTEGER NOT NULL DEFAULT (unixepoch()))",
  );
  db.exec(readFileSync("migrations/016_age_access.sql", "utf8"));
  for (let i = 0; i < 100; i++) await reserveModelOperation("alice");
  await expect(reserveModelOperation("alice")).rejects.toMatchObject({
    code: "TOO_MANY_REQUESTS",
  });
  await reserveModelOperation("bob");
  db.exec(
    "UPDATE model_usage SET day = date('now', '-1 day') WHERE owner_id = 'alice'",
  );
  await reserveModelOperation("alice");
  expect(
    db
      .prepare("SELECT operations FROM model_usage WHERE owner_id = 'alice'")
      .get()?.operations,
  ).toBe(1);
  db.close();
});
