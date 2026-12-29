import "server-only";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { query } from "../db";

// Only a restrictive signal is recorded. An adult/unknown/no-requirement
// client assertion must never erase a known minor restriction. A correction
// or transition to adulthood needs a separately reviewed verification path.
export const minorAgeBand = z.enum(["under13", "13-15", "16-17"]);
export type MinorAgeBand = z.infer<typeof minorAgeBand>;
export const ageAccessMessage =
  "This account is limited to private on-device access. Contact support for account or age-access questions.";

export async function recordMinorAgeBand(owner: string, band: MinorAgeBand) {
  await query(
    `INSERT INTO account_age_access(owner_id, band) VALUES (?, ?)
     ON CONFLICT(owner_id) DO UPDATE SET band=CASE
       WHEN account_age_access.band='under13' OR excluded.band='under13' THEN 'under13'
       WHEN account_age_access.band='13-15' OR excluded.band='13-15' THEN '13-15'
       ELSE '16-17' END, observed_at=unixepoch()`,
    [owner, band],
  );
}

export async function cloudRestricted(owner: string) {
  const rows = await query<{ band: MinorAgeBand }>(
    "SELECT band FROM account_age_access WHERE owner_id=?",
    [owner],
  );
  return rows.length > 0;
}

export async function requireCloudAccess(owner: string) {
  if (await cloudRestricted(owner))
    throw new TRPCError({ code: "FORBIDDEN", message: ageAccessMessage });
}
