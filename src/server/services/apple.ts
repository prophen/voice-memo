import { TRPCError } from "@trpc/server";
import { decodeJwt, importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import { requiredEnv } from "~/lib/config";
import { runtimeEnv } from "../runtime";
import { query } from "../db";
import { accountPlan } from "./plans";

const bundle = "app.thoughtjar.ios";
const transaction = z.object({
  transactionId: z.string(),
  bundleId: z.literal(bundle),
  productId: z.literal("app.thoughtjar.ios.plus.monthly"),
  appAccountToken: z.uuid(),
  environment: z.enum(["Production", "Sandbox"]),
  purchaseDate: z.number().int(),
  signedDate: z.number().int(),
  expiresDate: z.number().int(),
  revocationDate: z.number().optional(),
});
export const purchaseInput = z.strictObject({
  transactionId: z.string().regex(/^\d{1,24}$/),
  environment: z.enum(["Production", "Sandbox"]),
});

export async function syncPurchase(
  owner: string,
  input: z.infer<typeof purchaseInput>,
) {
  if (
    input.environment === "Sandbox" &&
    !runtimeEnv("APPLE_SANDBOX_OWNER_IDS")
      ?.split(",")
      .some((id) => id.trim() === owner)
  )
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Use a designated Thoughtjar test account for sandbox purchases.",
    });
  const plan = await accountPlan(owner);
  const key = await importPKCS8(
    requiredEnv("APPLE_IAP_PRIVATE_KEY").replace(/\\n/g, "\n"),
    "ES256",
  );
  const token = await new SignJWT({ bid: bundle })
    .setProtectedHeader({
      alg: "ES256",
      kid: requiredEnv("APPLE_IAP_KEY_ID"),
      typ: "JWT",
    })
    .setIssuer(requiredEnv("APPLE_IAP_ISSUER_ID"))
    .setIssuedAt()
    .setExpirationTime("5m")
    .setAudience("appstoreconnect-v1")
    .sign(key);
  const origin =
    input.environment === "Production"
      ? "https://api.storekit.apple.com"
      : "https://api.storekit-sandbox.apple.com";
  // Only decode the transaction returned directly by Apple's authenticated
  // HTTPS endpoint. Never accept a JWS or an expiry date from the device.
  const response = await fetch(
    origin + "/inApps/v1/transactions/" + input.transactionId,
    {
      headers: { Authorization: "Bearer " + token },
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok)
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message:
        "Apple could not confirm the purchase. Try Restore Purchases later.",
    });
  const { signedTransactionInfo } = z
    .object({ signedTransactionInfo: z.string() })
    .parse(await response.json());
  const info = transaction.parse(decodeJwt(signedTransactionInfo));
  if (
    info.appAccountToken.toLowerCase() !== plan.accountToken ||
    info.transactionId !== input.transactionId ||
    info.environment !== input.environment
  )
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Restore with the Thoughtjar account used for this subscription.",
    });
  // Ignore late updates for older renewals. Revocation of the current
  // transaction takes effect immediately, even before its original expiry.
  await query(
    `UPDATE account_plans SET transaction_id=?,environment=?,purchased_at=?,verified_at=?,expires_at=?
    WHERE owner_id=? AND account_token=? AND (environment IS NOT 'Production' OR ?='Production') AND (purchased_at<? OR (transaction_id=? AND verified_at<=?))`,
    [
      info.transactionId,
      info.environment,
      info.purchaseDate,
      info.signedDate,
      info.revocationDate ? 0 : info.expiresDate,
      owner,
      plan.accountToken,
      info.environment,
      info.purchaseDate,
      info.transactionId,
      info.signedDate,
    ],
  );
  return accountPlan(owner);
}
