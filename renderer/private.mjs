import { dispatch } from "./dispatch.mjs";
import { z } from "zod";

export async function privateMedia(req, env, runner) {
  const url = new URL(req.url);
  if (url.pathname === "/private/scan" && req.method === "GET") {
    const page = await env.OUTPUT.list({
      prefix: "story-videos/",
      limit: 20,
      cursor: url.searchParams.get("cursor") || undefined,
    });
    return Response.json({
      keys: page.objects
        .filter((o) => o.uploaded.getTime() < Date.now() - 3600000)
        .map((o) => o.key),
      cursor: page.truncated ? page.cursor : "",
    });
  }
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
    const range =
      kind === "video" &&
      req.headers.get("range")?.match(/^bytes=(\d+)-(\d+)$/);
    const offset = range ? Number(range[1]) : 0;
    const length = range ? Number(range[2]) - offset + 1 : 0;
    const obj = await env.OUTPUT.get(
      key,
      range ? { range: { offset, length } } : undefined,
    );
    if (!obj) return new Response(null, { status: 404 });
    return new Response(obj.body, {
      status: range ? 206 : 200,
      headers: {
        "cache-control": "private, no-store",
        "content-type": kind === "video" ? "video/mp4" : "image/jpeg",
        "content-length": String(range ? length : obj.size),
        ...(range
          ? {
              "content-range":
                "bytes " + offset + "-" + range[2] + "/" + obj.size,
            }
          : {}),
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
  const result = await runner.normalizePhoto(await req.arrayBuffer(), mime);
  if (!result.ok) {
    const reason = await result.text();
    const stage =
      reason === "start container"
        ? "startup"
        : result.status === 400
          ? "decode"
          : result.status === 503
            ? "capacity"
            : result.status === 429
              ? "throttled"
              : reason.includes("start container")
                ? "startup"
                : reason.includes("proxying")
                  ? "proxy"
                  : reason === "disconnected"
                    ? "disconnected"
                    : "normalization-" + result.status;
    return new Response(stage, { status: result.status === 400 ? 400 : 503 });
  }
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
