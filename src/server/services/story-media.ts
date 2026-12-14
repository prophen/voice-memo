import "server-only";
import { z } from "zod";
import { requiredEnv } from "~/lib/config";
import { asset } from "~/lib/story-video";
import { storyVideos } from "./story-videos";

export function mediaRequest(path: string, options: RequestInit = {}) {
  const origin = new URL(requiredEnv("STORY_MEDIA_ORIGIN"));
  if (origin.protocol !== "https:" || !path.startsWith("/private/"))
    throw Error("Invalid media origin");
  const headers = new Headers(options.headers);
  headers.set("authorization", "Bearer " + requiredEnv("STORY_MEDIA_SECRET"));
  return fetch(origin.origin + path, {
    ...options,
    headers,
    redirect: "manual",
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(90000),
  });
}

export function mediaPath(
  projectId: string,
  kind: "visual" | "reference" | "video",
  id: string,
) {
  return (
    "/private/" +
    z.uuid().parse(projectId) +
    "/" +
    kind +
    "/" +
    z.uuid().parse(id)
  );
}

const source = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("reference"),
    personId: z.uuid(),
    permissionConfirmed: z.literal(true),
  }),
  z.strictObject({ kind: z.literal("photo") }),
  z.strictObject({
    kind: z.literal("illustration"),
    jobId: z.uuid().optional(),
    referenceIds: z.array(z.uuid()).max(5).optional(),
    sceneId: z.uuid(),
    model: z.string().min(1),
    promptVersion: z.string().min(1),
  }),
]);
export const normalized = z.strictObject({
  width: z.int().positive().max(1600),
  height: z.int().positive().max(1600),
  bytes: z
    .int()
    .positive()
    .max(8 * 1024 * 1024),
  mime: z.literal("image/jpeg"),
});
export async function storeImage(
  ownerId: string,
  projectId: string,
  revision: number,
  metadata: z.input<typeof source>,
  mime: string,
  bytes: Uint8Array,
) {
  const info = source.parse(metadata);
  const store = storyVideos(ownerId);
  const project = await store.get(projectId);
  if (!project || project.revision !== revision)
    throw Error("Project unavailable or changed");
  if (
    info.kind === "reference" &&
    project.settings.style !== "illustrated-memories"
  )
    throw Error("References require illustrated memories");
  if (
    !bytes.length ||
    bytes.length > 8 * 1024 * 1024 ||
    !["image/jpeg", "image/png", "image/webp"].includes(mime)
  )
    throw Error("Invalid image");
  const id = crypto.randomUUID();
  const path = mediaPath(
    projectId,
    info.kind === "reference" ? "reference" : "visual",
    id,
  );
  const result = await mediaRequest(path, {
    method: "PUT",
    headers: { "content-type": mime },
    body: new Uint8Array(bytes),
  });
  if (!result.ok) throw Error("Image upload failed");
  try {
    const image = asset.parse({
      version: 1,
      id,
      ...info,
      ...normalized.parse(await result.json()),
    });
    if (!(await store.registerAsset(projectId, revision, image)))
      throw Error("Project changed or image limit exceeded");
    return image;
  } catch (error) {
    await mediaRequest(path, { method: "DELETE" }).catch(() => undefined);
    throw error;
  }
}
export async function readImage(
  ownerId: string,
  projectId: string,
  id: string,
  kind: "reference" | "visual",
) {
  const manifest = (await storyVideos(ownerId).assets(projectId)).find(
    (a) => a.id === id,
  );
  if (!manifest || (manifest.kind === "reference") !== (kind === "reference"))
    throw Error("Unknown image");
  const result = await mediaRequest(mediaPath(projectId, kind, id));
  if (!result.ok || result.headers.get("content-type") !== "image/jpeg")
    throw Error("Image unavailable");
  const bytes = await result.arrayBuffer();
  if (bytes.byteLength !== manifest.bytes) throw Error("Incomplete image");
  return new Uint8Array(bytes);
}
