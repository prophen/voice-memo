import { z } from "zod";
import { requiredEnv } from "~/lib/config";
import { audioTypes } from "~/lib/memo";
const payloadSchema = z.object({
  owner: z.string().min(1),
  key: z.string().regex(/^questions\/[a-f0-9-]+\/audio\.(webm|m4a|ogg)$/),
  size: z
    .number()
    .int()
    .positive()
    .max(2 * 1024 * 1024),
  contentType: z.enum(audioTypes),
  expires: z.number().int(),
});
const encoder = new TextEncoder();
const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const decode = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
async function key() {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(`voice-upload-ticket:${requiredEnv("HARAKUMO_API_KEY")}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
export async function signVoiceTicket(payload: z.infer<typeof payloadSchema>) {
  const data = encoder.encode(JSON.stringify(payloadSchema.parse(payload)));
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await key(), data),
  );
  return `${encode(data)}.${encode(signature)}`;
}
export async function readVoiceTicket(ticket: string, owner: string) {
  const [data, signature, extra] = ticket.split(".");
  if (!data || !signature || extra || ticket.length > 4000)
    throw new Error("Invalid upload ticket");
  const bytes = decode(data);
  if (
    !(await crypto.subtle.verify("HMAC", await key(), decode(signature), bytes))
  )
    throw new Error("Invalid upload ticket");
  const result = payloadSchema.parse(
    JSON.parse(new TextDecoder().decode(bytes)),
  );
  if (result.owner !== owner || result.expires < Date.now())
    throw new Error("Expired or invalid upload ticket");
  return result;
}
