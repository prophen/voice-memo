import { avatarRequest } from "./story-avatars";
import { getAvatar } from "../services/story-avatars";
import { sharedVideo } from "../services/story-shares";
import { z } from "zod";
import { audioRange } from "~/lib/audio-range";
import { routeUser, boundedBody } from "../route-auth";
import { storyVideos } from "../services/story-videos";
import {
  mediaPath,
  mediaRequest,
  readImage,
  storeImage,
} from "../services/story-media";
import { storiesEnabled } from "../services/story-dispatch";
import { selectedReferences } from "~/lib/story-people";

const missing = () =>
  new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
export async function deliver(
  request: Request,
  projectId: string,
  id: string,
  size: number,
) {
  const range = audioRange(request.headers.get("range"), size);
  if (range === false)
    return new Response(null, {
      status: 416,
      headers: { "content-range": "bytes */" + size },
    });
  const part = range ? "bytes=" + range.start + "-" + range.end : "";
  const bytes = range ? range.end - range.start + 1 : size;
  const result = await mediaRequest(mediaPath(projectId, "video", id), {
    headers: part ? { range: part } : {},
  });
  const expected = range
    ? "bytes " + range.start + "-" + range.end + "/" + size
    : "";
  if (
    result.status !== (range ? 206 : 200) ||
    result.headers.get("content-type") !== "video/mp4" ||
    Number(result.headers.get("content-length")) !== bytes ||
    (range && result.headers.get("content-range") !== expected)
  )
    return missing();
  return new Response(result.body, {
    status: result.status,
    headers: {
      "cache-control": "private, no-store",
      "content-type": "video/mp4",
      "content-length": String(bytes),
      "accept-ranges": "bytes",
      "referrer-policy": "no-referrer",
      "content-disposition":
        (new URL(request.url).searchParams.has("download")
          ? "attachment"
          : "inline") + '; filename="thoughtjar.mp4"',
      ...(range ? { "content-range": expected } : {}),
    },
  });
}
export async function story(request: Request) {
  try {
    const url = new URL(request.url);
    const parts = url.pathname.split("/");
    const [, , , p, kind, asset] = parts;
    if (request.method === "GET" && parts.length === 5 && p === "share") {
      const link = await sharedVideo(z.uuid().parse(kind));
      return link
        ? await deliver(request, link.project, link.job, link.bytes)
        : missing();
    }
    const user = await routeUser(request);
    if (!user || parts.length !== 6) return missing();
    if (p === "avatars" && kind)
      return await avatarRequest(request, user.id, kind, z.uuid().parse(asset));
    const projectId = z.uuid().parse(p),
      id = z.uuid().parse(asset);
    const store = storyVideos(user.id),
      video = await store.get(projectId);
    if (!video) return missing();
    if (request.method === "GET") {
      if (kind === "video") {
        const job = await store.getJob(id);
        return job?.projectId === projectId &&
          job.output &&
          job.output.id === id
          ? await deliver(request, projectId, id, job.output.bytes)
          : missing();
      }
      if (kind !== "visual" && kind !== "reference") return missing();
      const bytes = await readImage(user.id, projectId, id, kind);
      return new Response(bytes, {
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "private, no-store",
        },
      });
    }
    if (
      request.method !== "POST" ||
      !storiesEnabled(user.id) ||
      Number(request.headers.get("x-revision")) !== video.revision
    )
      return missing();
    const board = await store.load(projectId, video.revision);
    if (!board) return missing();
    const mime = request.headers.get("content-type") ?? "";
    const upload = async (
      info:
        | { kind: "photo" }
        | { kind: "reference"; personId: string; permissionConfirmed: true },
    ) =>
      storeImage(
        user.id,
        projectId,
        video.revision,
        info,
        mime,
        await boundedBody(request, 8 * 1024 * 1024),
      );
    if (
      kind === "avatar" &&
      video.settings.illustrationStyle === "cartoon" &&
      video.settings.style === "illustrated-memories"
    ) {
      if (board.people.length >= 10 || board.people.some((p) => p.id === id))
        return missing();
      const avatar = await getAvatar(user.id, id);
      if (!avatar) return missing();
      const ref = await storeImage(
        user.id,
        projectId,
        video.revision,
        { kind: "reference", personId: id, permissionConfirmed: true },
        "image/jpeg",
        avatar.bytes,
      );
      board.people.push({
        id,
        label: avatar.label,
        permissionConfirmed: true,
        referenceIds: [ref.id],
      });
    } else if (kind === "photo" && video.settings.style === "scrapbook") {
      const scene = board.scenes.find((s) => s.id === id);
      if (!scene) return missing();
      scene.assetIds = [(await upload({ kind: "photo" })).id];
    } else if (
      kind === "reference" &&
      video.settings.style === "illustrated-memories" &&
      request.headers.get("x-permission") === "yes"
    ) {
      let person = board.people.find((p) => p.id === id);
      if (!person) {
        if (board.people.length >= 10) return missing();
        person = {
          id,
          label: z
            .string()
            .trim()
            .min(1)
            .max(80)
            .parse(decodeURIComponent(request.headers.get("x-label") ?? "")),
          permissionConfirmed: true,
          referenceIds: [],
        };
        board.people.push(person);
      }
      const replace = request.headers.get("x-replace");
      if (replace && !person.referenceIds.includes(replace)) return missing();
      if (
        !replace &&
        (person.referenceIds.length >= 5 ||
          board.scenes.some(
            (s) =>
              s.personIds.includes(id) &&
              selectedReferences(board, s.id).length >= 5,
          ))
      )
        return missing();
      const image = await upload({
        kind: "reference",
        personId: id,
        permissionConfirmed: true,
      });
      person.referenceIds = person.referenceIds
        .filter((ref) => ref !== replace)
        .concat(image.id);
    } else return missing();
    return new Response(null, {
      status: (await store.save(projectId, video.revision, board)) ? 204 : 409,
    });
  } catch {
    return missing();
  }
}
