import { story } from "~/server/http/story";
import { advance } from "~/server/http/story-advance";
import assets from "virtual:edge-assets";
import { serveMobile } from "~/server/http/mobile";
import { withRuntimeEnv, type RuntimeEnv } from "~/server/runtime";
import { handleTRPC } from "~/server/http/trpc";
import { serveAudio } from "~/server/http/audio";
import { serveLive } from "~/server/http/live";
import { serveVoice } from "~/server/http/voice";
import { z } from "zod";
import { audioRange } from "~/lib/audio-range";
import { sharedMemo } from "~/server/services/shares";
import { logFailure } from "~/server/diagnostics";
const security = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
};
function methodNotAllowed(allow: string) {
  return new Response("Method not allowed", {
    status: 405,
    headers: { Allow: allow, "Cache-Control": "no-store" },
  });
}
async function route(request: Request) {
  const path = new URL(request.url).pathname;
  if (path === "/api/story/advance") return advance(request);
  if (path.startsWith("/api/story/")) return story(request);
  if (path.startsWith("/api/mobile/v1/")) return serveMobile(request);
  if (path === "/api/health")
    return Response.json(
      { ok: true, runtime: "edge", version: "no-sleep-v1" },
      { headers: { "Cache-Control": "no-store" } },
    );
  if (path.startsWith("/api/trpc/"))
    return ["GET", "POST"].includes(request.method)
      ? handleTRPC(request)
      : methodNotAllowed("GET, POST");
  if (path === "/api/voice")
    return request.method === "POST"
      ? serveVoice(request)
      : methodNotAllowed("POST");
  if (path === "/api/live")
    return request.method === "POST"
      ? serveLive(request)
      : methodNotAllowed("POST");
  const audio = /^\/api\/audio\/([^/]+)$/.exec(path);
  if (audio)
    return request.method === "GET"
      ? serveAudio(request, audio[1]!)
      : methodNotAllowed("GET");
  if (path.startsWith("/api/"))
    return new Response("Not found", { status: 404 });
  if (!["GET", "HEAD"].includes(request.method))
    return methodNotAllowed("GET, HEAD");
  if (path === "/manifest.webmanifest")
    return Response.json({
      name: "Thoughtjar",
      short_name: "Thoughtjar",
      start_url: "/",
      display: "standalone",
      background_color: "#FFF8EC",
      theme_color: "#FFF8EC",
      icons: [
        { src: "/icon.png", sizes: "512x512", type: "image/png" },
        { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
      ],
    });
  const file = assets[path];
  let status = 200;
  if (!file) {
    const memo = /^\/memos\/([^/]+)\/?$/.exec(path);
    const share = /^\/(?:share|s)\/([^/]+)\/?$/.exec(path);
    const valid =
      path === "/" ||
      path === "/login" ||
      path === "/privacy" ||
      path === "/support" ||
      path === "/settings" ||
      (memo && z.string().uuid().safeParse(memo[1]).success);
    if (share && z.string().uuid().safeParse(share[1]).success) {
      if (!(await sharedMemo(share[1]!))) status = 404;
    } else if (!valid) status = 404;
    // Missing files must never return HTML with a successful status.
    if (path.startsWith("/assets/") || /\.[a-z0-9]+$/i.test(path))
      return new Response("Not found", { status: 404 });
  }
  const asset = file ?? assets["/index.html"]!;
  const immutable = !!file && path.startsWith("/assets/");
  const gzip =
    asset.gzip && /\bgzip\b/.test(request.headers.get("accept-encoding") ?? "");
  const headers = {
    "Content-Type": asset.type,
    "Cache-Control": immutable
      ? "public, max-age=31536000, immutable"
      : "no-store",
    Vary: "Accept-Encoding",
    ETag: asset.etag,
    ...(gzip ? { "Content-Encoding": "gzip" } : {}),
  };
  if (immutable && request.headers.get("if-none-match") === asset.etag)
    return new Response(null, { status: 304, headers });
  // Media players (iPhone Safari above all) need byte ranges to play audio.
  if (file && asset.type.startsWith("audio/")) {
    const bytes = Uint8Array.from(atob(asset.body), (c) => c.charCodeAt(0));
    const size = bytes.byteLength;
    const range = audioRange(request.headers.get("range"), size);
    const audioHeaders = {
      "Content-Type": asset.type,
      "Cache-Control": "public, max-age=3600",
      "Accept-Ranges": "bytes",
      ETag: asset.etag,
    };
    if (range === false)
      return new Response(null, {
        status: 416,
        headers: { ...audioHeaders, "Content-Range": `bytes */${size}` },
      });
    const slice = range ? bytes.subarray(range.start, range.end + 1) : bytes;
    return new Response(request.method === "HEAD" ? null : slice, {
      status: range ? 206 : 200,
      headers: {
        ...audioHeaders,
        "Content-Length": String(slice.byteLength),
        ...(range
          ? { "Content-Range": `bytes ${range.start}-${range.end}/${size}` }
          : {}),
      },
    });
  }
  const body =
    request.method === "HEAD"
      ? null
      : Uint8Array.from(atob(gzip ? asset.gzip! : asset.body), (c) =>
          c.charCodeAt(0),
        );
  return new Response(body, {
    status,
    headers,
    encodeBody: "manual",
  } as ResponseInit);
}
const worker = {
  fetch(
    request: Request,
    env: RuntimeEnv,
    context: { waitUntil(task: Promise<unknown>): void },
  ) {
    // The worker URL is authoritative; runtime proxies may retain an internal
    // Host header. Normalize it before the shared same-origin mutation check.
    const incomingHeaders = new Headers(request.headers);
    incomingHeaders.set("host", new URL(request.url).host);
    request = new Request(request, { headers: incomingHeaders });
    return withRuntimeEnv({ ...env, NODE_ENV: "production" }, async () => {
      try {
        const pending = route(request);
        if (
          request.method === "POST" &&
          new URL(request.url).pathname === "/api/mobile/v1/delete-account"
        ) {
          // Keep provider closure and receipt persistence alive on disconnect.
          context.waitUntil(pending);
        }
        const response = await pending;
        const headers = new Headers(response.headers);
        for (const [key, value] of Object.entries(security))
          headers.set(key, value);
        if (!headers.has("Cache-Control"))
          headers.set("Cache-Control", "private, no-store");
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          encodeBody: "manual",
          headers,
        } as ResponseInit);
      } catch (error) {
        logFailure("edge-request", error);
        return new Response(
          "We could not complete that request. Please retry.",
          {
            status: 503,
            headers: { ...security, "Cache-Control": "no-store" },
          },
        );
      }
    });
  },
};

export default worker;
