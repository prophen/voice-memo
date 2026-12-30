import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import Harakumo from "@harakumo/sdk";
import { requiredEnv, resourceId } from "../src/lib/config";
nextEnv.loadEnvConfig(process.cwd());
async function migrate() {
  const hk = new Harakumo({
    apiKey: requiredEnv("HARAKUMO_API_KEY"),
    baseUrl: "https://harakumo.com",
    maxRetries: 0,
  });
  const id = resourceId("HARAKUMO_DATABASE_ID");
  await hk.databases.query(
    id,
    "CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL)",
  );
  for (const [version, name] of [
    [1, "001_initial"],
    [2, "002_accounts"],
    [3, "003_delight"],
    [4, "004_model_usage"],
    [5, "005_story_videos"],
    [6, "006_story_alignment"],
    [7, "007_story_media"],
    [8, "008_story_limits"],
    [9, "009_story_dispatch"],
    [10, "010_story_shares"],
    [11, "011_story_batches"],
    [12, "012_story_avatars"],
    [13, "013_account_deletion"],
    [14, "014_public_moderation"],
    [15, "015_plans"],
    [16, "016_age_access"],
  ] as const) {
    const applied = await hk.databases.query(
      id,
      "SELECT id FROM schema_migrations WHERE name = ?",
      [name],
    );
    if (applied.results.length) {
      continue;
    }
    if (version === 2) {
      const columns = await hk.databases.query(id, "PRAGMA table_info(memos)");
      if (!columns.results.some((c) => c.name === "owner_id"))
        await hk.databases.query(
          id,
          "ALTER TABLE memos ADD COLUMN owner_id TEXT",
        );
    }
    const sql = await readFile(
      new URL(`../migrations/${name}.sql`, import.meta.url),
      "utf8",
    );
    // Every DDL statement is idempotent; batches are NOT assumed transactional.
    for (const statement of sql
      .split(/;(?=\s*(?:CREATE|--|$))/)
      .map((s) => s.trim())
      .filter(Boolean))
      await hk.databases.query(id, statement);
    await hk.databases.query(
      id,
      "INSERT OR IGNORE INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)",
      [version, name, new Date().toISOString()],
    );
    console.log(`Applied ${name}.`);
  }
}
migrate().catch((error: unknown) => {
  // Never print remote response bodies or credentials.
  console.error(
    error instanceof Error && error.message.startsWith("Missing ")
      ? error.message
      : "Migration failed. Check project credentials, database ID, and Harakumo availability. Safe to retry.",
  );
  process.exitCode = 1;
});
