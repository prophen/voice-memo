import { z } from "zod";
import { boundedBody } from "../route-auth";
import {
  avatarBytes,
  avatarDraft,
  getAvatar,
  removeAvatar,
  saveAvatar,
} from "../services/story-avatars";
import { storiesEnabled } from "../services/story-dispatch";

export async function avatarRequest(
  request: Request,
  owner: string,
  action: string,
  id: string,
) {
  const reply = (status: number, bytes?: Uint8Array) =>
    new Response(bytes ? new Uint8Array(bytes) : null, {
      status,
      headers: {
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        ...(bytes ? { "content-type": "image/jpeg" } : {}),
      },
    });
  if (request.method === "GET" && action === "sheet") {
    const avatar = await getAvatar(owner, id);
    return avatar ? reply(200, avatar.bytes) : reply(404);
  }
  if (request.method !== "POST") return reply(404);
  if (action === "remove")
    return reply((await removeAvatar(owner, id)) ? 204 : 404);
  if (
    !storiesEnabled(owner) ||
    request.headers.get("x-permission") !== "yes" ||
    !["generate", "describe", "save"].includes(action)
  )
    return reply(404);
  if (action === "describe") {
    if (request.headers.get("content-type") !== "text/plain") return reply(415);
    const description = new TextDecoder()
      .decode(await boundedBody(request, 4000))
      .trim();
    if (!description || description.length > 1000) return reply(400);
    const sheet = await avatarDraft(owner, id, { description });
    return sheet ? reply(200, sheet) : reply(429);
  }
  const mime = z
    .enum(["image/jpeg", "image/png", "image/webp"])
    .parse(request.headers.get("content-type"));
  const bytes = await boundedBody(request, avatarBytes);
  if (!bytes.length) return reply(400);
  if (action === "save") {
    const label = z
      .string()
      .trim()
      .min(1)
      .max(80)
      .parse(decodeURIComponent(request.headers.get("x-label") ?? ""));
    return reply((await saveAvatar(owner, label, mime, bytes)) ? 204 : 409);
  }
  const sheet = await avatarDraft(owner, id, { mime, bytes });
  return sheet ? reply(200, sheet) : reply(429);
}
