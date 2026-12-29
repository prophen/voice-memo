import "server-only";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { resourceId } from "~/lib/config";
import { getSession, type SessionUser } from "~/lib/session";
import { query } from "../db";
import { getHarakumo } from "../harakumo";
import { authAction } from "./auth";

function receiptDigest(owner: string, requestId: string) {
  return createHash("sha256")
    .update(JSON.stringify([owner, requestId]))
    .digest("hex");
}

export async function deletionConfirmed(owner: string, requestId: string) {
  const rows = await query(
    "SELECT 1 FROM account_deletion_receipts WHERE digest=?",
    [receiptDigest(owner, requestId)],
  );
  return rows.length > 0;
}

export async function deleteAccount(
  user: SessionUser,
  password: string,
  requestId?: string,
) {
  // Verify the current password before touching data. The session email
  // alone would be insufficient if an identity had changed since sign-in.
  const { token } = await authAction("login", { email: user.email, password });
  const fresh = token && (await getSession(token));
  if (!token || !fresh || !fresh.verified || fresh.id !== user.id)
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Sign in again before deleting your account.",
    });

  // Commit the purge before invalidating the only credential that can retry
  // it. Never store the password or session in the cleanup queue.
  await query("INSERT OR IGNORE INTO account_deletions(owner_id) VALUES (?)", [
    user.id,
  ]);
  try {
    await authAction("delete-account", { token, password });
  } catch {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message:
        "Your online memos were removed. Account closure could not be confirmed. Retry Delete Account.",
    });
  }
  // A failed provider closure retains the restriction. Erase it only after
  // the identity is gone; retry transient failures without restoring access.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await query("DELETE FROM account_age_access WHERE owner_id=?", [user.id]);
      break;
    } catch {
      if (attempt === 3)
        console.error(
          "Could not remove the account age restriction after closure.",
        );
      else await new Promise((resolve) => setTimeout(resolve, attempt * 250));
    }
  }
  // A purge alone does not prove the identity was closed. Only issue
  // a receipt after the provider has explicitly confirmed deletion.
  if (requestId) {
    const digest = receiptDigest(user.id, requestId);
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await query(
          "INSERT OR IGNORE INTO account_deletion_receipts(digest) VALUES (?)",
          [digest],
        );
        break;
      } catch {
        if (attempt === 3) {
          // Still deliver direct confirmation during a sustained outage.
          console.error("Could not persist the account deletion receipt.");
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 250));
      }
    }
  }
  return { ok: true };
}

// Called by the authenticated periodic maintenance endpoint. Reserve a small
// batch so an unavailable object cannot block all the accounts behind it.
export async function cleanupAccountAudio() {
  await query(
    "DELETE FROM account_deletions WHERE requested_at < unixepoch()-86400",
  );
  await query(
    "DELETE FROM account_deletion_receipts WHERE confirmed_at < unixepoch()-7776000",
  );
  const batch = await query<{ audio_key: string; final: number }>(
    `UPDATE account_audio_cleanup SET due_at=unixepoch()+300 WHERE audio_key IN
       (SELECT audio_key FROM account_audio_cleanup WHERE due_at<=unixepoch() ORDER BY due_at LIMIT 10)
     RETURNING audio_key, final_at<=unixepoch() AS final`,
  );
  await Promise.all(
    batch.map(async ({ audio_key, final }) => {
      await getHarakumo().storage.deleteObject(
        resourceId("HARAKUMO_BUCKET_ID"),
        audio_key,
      );
      await query(
        final
          ? "DELETE FROM account_audio_cleanup WHERE audio_key=?"
          : "UPDATE account_audio_cleanup SET due_at=final_at WHERE audio_key=?",
        [audio_key],
      );
    }),
  );
}
