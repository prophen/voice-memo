import { dispatch } from "./dispatch.mjs";
import { z } from "zod";

export async function privateMedia(req, env, runner) {
  const parts = new URL(req.url).pathname.split("/");
  const [, , project, kind, id] = parts;
  if (!z.uuid().safeParse(project).success)
    return new Response(null, { status: 400 });
  const prefix = "story-videos/" + project + "/";
  if (req.method === "DELETE" && parts.length === 3) {
    await runner.cancelStory(project);
    let page;
    do {
      page = await env.OUTPUT.list({ prefix, limit: 100 });
      if (page.objects.length)
        await env.OUTPUT.delete(page.objects.map((o) => o.key));
    } while (page.truncated);
    return new Response(null, { status: 204 });
  }
  if (parts.length === 5 && kind === "render" && z.uuid().safeParse(id).success)
    return dispatch(req, env, runner, project, id);
  if (
    parts.length !== 5 ||
    !z.uuid().safeParse(id).success ||
    !["reference", "visual", "video"].includes(kind)
  )
    return new Response(null, { status: 400 });
  const key = prefix + kind + "/" + id;
  if (req.method === "DELETE") {
    await env.OUTPUT.delete(key);
    return new Response(null, { status: 204 });
  }
  if (req.method === "GET") {
    const obj = await env.OUTPUT.get(key);
    if (!obj) return new Response(null, { status: 404 });
    return new Response(obj.body, {
      headers: {
        "cache-control": "private, no-store",
        "content-type": kind === "video" ? "video/mp4" : "image/jpeg",
        "content-length": String(obj.size),
      },
    });
  }
  if (req.method !== "PUT" || kind === "video")
    return new Response(null, { status: 405 });
  const size = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size < 1 || size > 8 * 1024 * 1024)
    return new Response(null, { status: 413 });
  const mime = req.headers.get("content-type");
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime))
    return new Response(null, { status: 415 });
  const result = await runner.normalize(await req.arrayBuffer(), mime);
  if (!result.ok) return new Response(null, { status: 400 });
  const content = await result.arrayBuffer();
  const width = Number(result.headers.get("x-width")),
    height = Number(result.headers.get("x-height"));
  if (
    !width ||
    !height ||
    !content.byteLength ||
    content.byteLength > 8 * 1024 * 1024
  )
    return new Response(null, { status: 422 });
  const stored = await env.OUTPUT.put(key, content, {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "image/jpeg" },
  });
  return stored
    ? Response.json({
        width,
        height,
        bytes: content.byteLength,
        mime: "image/jpeg",
      })
    : new Response(null, { status: 409 });
}
