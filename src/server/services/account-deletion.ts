import "server-only";
import { TRPCError } from "@trpc/server";
import { resourceId } from "~/lib/config";
import { getSession, type SessionUser } from "~/lib/session";
import { query } from "../db";
import { getHarakumo } from "../harakumo";
import { authAction } from "./auth";

export async function deleteAccount(user: SessionUser, password: string) {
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
  return { ok: true };
}

// Called by the authenticated periodic maintenance endpoint. Reserve a small
// batch so an unavailable object cannot block all the accounts behind it.
export async function cleanupAccountAudio() {
  await query(
    "DELETE FROM account_deletions WHERE requested_at < unixepoch()-86400",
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
