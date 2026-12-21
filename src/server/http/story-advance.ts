import { cleanupAccountAudio } from "../services/account-deletion";
import { z } from "zod";
import { cleanupStories } from "../services/story-cleanup";
import { timingSafeEqual } from "node:crypto";
import { runtimeEnv } from "../runtime";
import { advanceStory } from "../services/story-dispatch";
export async function advance(request: Request) {
  const secret = runtimeEnv("STORY_JOB_SECRET");
  const encode = (str: string) => new TextEncoder().encode(str);
  const actual = encode(request.headers.get("authorization") ?? "");
  const expected = encode("Bearer " + secret);
  if (
    request.method !== "POST" ||
    !secret ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return new Response(null, { status: 404 });
  const target = request.headers.get("x-story-render");
  if (target !== null) {
    if (!z.uuid().safeParse(target).success)
      return new Response(null, { status: 400 });
    await advanceStory(target);
    return new Response(null, { status: 204 });
  }
  const results = await Promise.allSettled([
    advanceStory(),
    cleanupStories(),
    cleanupAccountAudio(),
  ]);
  if (results.some((r) => r.status === "rejected"))
    return new Response(null, { status: 503 });
  return new Response(null, { status: 204 });
}
