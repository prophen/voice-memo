import { v5 as uuidv5 } from "uuid";
import { TRPCError } from "@trpc/server";
import { reserveModelOperation } from "./model-usage";
import { query } from "../db";
import { runtimeEnv } from "../runtime";

export const plansEnabled = () => runtimeEnv("THOUGHTJAR_PLANS") === "1";
const limits = {
  free: { minutes: 30, questions: 5 },
  plus: { minutes: 300, questions: 100 },
};

export async function accountPlan(owner: string) {
  await query(
    "INSERT INTO account_plans(owner_id, account_token) VALUES (?,?) ON CONFLICT(owner_id) DO NOTHING",
    // A failed identity closure can remove the plan row. Recreate the same
    // app-specific UUID for Restore Purchases on that surviving identity.
    [owner, uuidv5(owner, "2b297c63-0c95-4439-980f-52785eb75e74")],
  );
  const [row] = await query<{
    account_token: string;
    expires_at: number;
    audio_ms: number;
    questions: number;
    current_month: number;
  }>(
    "SELECT *, month=strftime('%Y-%m','now') AS current_month FROM account_plans WHERE owner_id=?",
    [owner],
  );
  if (!row) throw new Error("Missing plan");
  const plus = row.expires_at > Date.now();
  return {
    accountToken: row.account_token,
    plus,
    ...limits[plus ? "plus" : "free"],
    usedMilliseconds: row.current_month ? row.audio_ms : 0,
    usedQuestions: row.current_month ? row.questions : 0,
  };
}

export async function requirePlus(owner: string) {
  if (plansEnabled() && !(await accountPlan(owner)).plus)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "New drafts and Morning Rewind require Thoughtjar Plus. Open Account on iPhone to upgrade.",
    });
}

// Reserve atomically across web and iPhone. Release failed calls only in the
// month that was charged, even when a request spans midnight on the first.
export async function reserveAllowance(
  owner: string,
  kind: "audio_ms" | "questions",
  amount: number,
) {
  if (!plansEnabled()) return;
  await accountPlan(owner);
  const audio = kind === "audio_ms";
  const used =
    "(CASE WHEN month=strftime('%Y-%m','now') THEN " + kind + " ELSE 0 END)";
  const other = audio ? "questions" : "audio_ms";
  const [reservation] = await query<{ month: string }>(
    `UPDATE account_plans SET month=strftime('%Y-%m','now'), ${kind}=${used}+?,
     ${other}=CASE WHEN month=strftime('%Y-%m','now') THEN ${other} ELSE 0 END
     WHERE owner_id=? AND ${used}+? <= CASE WHEN expires_at>? THEN ? ELSE ? END RETURNING month`,
    [
      amount,
      owner,
      amount,
      Date.now(),
      audio ? limits.plus.minutes * 60000 : limits.plus.questions,
      audio ? limits.free.minutes * 60000 : limits.free.questions,
    ],
  );
  if (!reservation)
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message:
        (audio
          ? "Not enough transcription minutes left."
          : "Monthly Pip question limit reached.") +
        " Resets on the first of the month (UTC). See Account on iPhone.",
    });
  return async () => {
    await query(
      `UPDATE account_plans SET ${kind}=max(0,${kind}-?) WHERE owner_id=? AND month=?`,
      [amount, owner, reservation.month],
    );
  };
}

export async function reserveMeteredOperation(
  owner: string,
  kind: "questions" | "audio_ms",
  amount: number,
) {
  const release = await reserveAllowance(owner, kind, amount);
  try {
    await reserveModelOperation(owner);
    return release;
  } catch (error) {
    await release?.();
    throw error;
  }
}
