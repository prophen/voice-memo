import { TRPCError } from "@trpc/server";
import { query } from "../db";
import { requireCloudAccess } from "./age-access";

import { runtimeEnv } from "../runtime";

export function unlimitedImages(ownerId: string) {
  const account = runtimeEnv("STORY_UNLIMITED_IMAGE_OWNER_ID")?.trim();
  return !!account && account !== "*" && account === ownerId;
}

export async function reserveModelOperation(ownerId: string, kind?: "image") {
  await requireCloudAccess(ownerId);
  // Story request tables still record every image attempt.
  if (kind === "image" && unlimitedImages(ownerId)) return;
  const rows = await query(
    `INSERT INTO model_usage (owner_id, day, operations) VALUES (?, date('now'), 1)
     ON CONFLICT(owner_id) DO UPDATE SET day = excluded.day,
       operations = CASE WHEN day = excluded.day THEN operations + 1 ELSE 1 END
     WHERE day <> excluded.day OR operations < 100
     RETURNING operations`,
    [ownerId],
  );
  if (!rows.length)
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Daily AI limit reached. Try again after midnight UTC.",
    });
}
