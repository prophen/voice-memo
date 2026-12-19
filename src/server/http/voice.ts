import { TRPCError } from "@trpc/server";
import { reserveModelOperation } from "~/server/services/model-usage";
import { z } from "zod";
import { routeUser, boundedBody } from "../route-auth";
import { getOpenAI, transcribe } from "../openai";
import { audioTypes, audioExtension } from "~/lib/memo";
import { liveVoices } from "~/lib/live";
import { runtimeEnv } from "../runtime";
import { resourceId } from "~/lib/config";
import { getHarakumo } from "../harakumo";
import { readAudio } from "../services/storage";
import { signVoiceTicket, readVoiceTicket } from "../services/voice-ticket";
import { logFailure } from "../diagnostics";
export const speechInput = z.object({
  text: z.string().trim().min(1).max(4096),
  voice: z.enum(liveVoices).default("marin"),
});
export async function speechResponse(
  owner: string,
  data: z.infer<typeof speechInput>,
) {
  await reserveModelOperation(owner);
  const speech = await getOpenAI().audio.speech.create({
    model: runtimeEnv("OPENAI_TTS_MODEL") ?? "gpt-4o-mini-tts",
    voice: data.voice,
    input: data.text,
    response_format: "mp3",
  });
  return new Response(speech.body, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "audio/mpeg",
    },
  });
}
const input = z.union([
  speechInput,
  z.object({
    action: z.literal("presign"),
    contentType: z.enum(audioTypes),
    size: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
  }),
  z.object({ action: z.literal("transcribe"), ticket: z.string().max(4000) }),
]);
export async function serveVoice(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const user = await routeUser(request);
    if (!user)
      return new Response("Please sign in again.", { status: 401, headers });
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return new Response("Upload audio directly to Storage first.", {
        status: 415,
        headers,
      });
    let data: z.infer<typeof input>;
    try {
      data = input.parse(
        JSON.parse(new TextDecoder().decode(await boundedBody(request, 20000))),
      );
    } catch {
      return new Response("Invalid voice request", { status: 400, headers });
    }
    if ("text" in data) {
      return await speechResponse(user.id, data);
    }
    const bucket = resourceId("HARAKUMO_BUCKET_ID");
    if (data.action === "presign") {
      const key = `questions/${crypto.randomUUID()}/audio.${audioExtension(data.contentType)}`;
      const signed = await getHarakumo().storage.presign(bucket, {
        key,
        method: "put",
        contentType: data.contentType,
        size: data.size,
        maxBytes: 2 * 1024 * 1024,
        expiresIn: 900,
      });
      const ticket = await signVoiceTicket({
        key,
        size: data.size,
        contentType: data.contentType,
        owner: user.id,
        expires: Date.now() + 900000,
      });
      return Response.json({ url: signed.url, ticket }, { headers });
    }
    let uploaded: Awaited<ReturnType<typeof readVoiceTicket>>;
    try {
      uploaded = await readVoiceTicket(data.ticket, user.id);
    } catch {
      return new Response(
        "This question upload expired. Please record again.",
        { status: 400, headers },
      );
    }
    try {
      const audio = await readAudio(
        uploaded.key,
        uploaded.size,
        2 * 1024 * 1024,
      );
      await reserveModelOperation(user.id);
      const text = await transcribe(
        audio,
        uploaded.key.split("/").pop()!,
        uploaded.contentType,
        60000,
      );
      return Response.json({ text }, { headers });
    } finally {
      await getHarakumo()
        .storage.deleteObject(bucket, uploaded.key)
        .catch((error: unknown) => logFailure("question-audio-cleanup", error));
    }
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS")
      return new Response(error.message, { status: 429, headers });
    logFailure("voice", error);
    return new Response(
      "Voice processing failed. Please try again; you can also type your question.",
      { status: 502, headers },
    );
  }
}
