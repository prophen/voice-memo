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
  await advanceStory();
  return new Response(null, { status: 204 });
}
