import { z } from "zod";
import { timeline } from "./template.mjs";

const inputKey = (job) => "story-videos/" + job.projectId + "/input/" + job.id;
export const outputKey = (job) =>
  "story-videos/" + job.projectId + "/video/" + job.id;
export async function dispatch(req, env, runner, projectId, id) {
  const prior = await runner.status(id);
  if (prior && prior.projectId !== projectId)
    return new Response(null, { status: 404 });
  if (req.method === "GET")
    return prior ? Response.json(prior) : new Response(null, { status: 404 });
  if (req.method === "DELETE") {
    await runner.cancelStory(projectId, id);
    await removeInputs(env.OUTPUT, { projectId, id });
    return new Response(null, { status: 204 });
  }
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (prior) return Response.json(prior);
  const size = Number(req.headers.get("content-length"));
  if (!size || size > 16 * 1024 * 1024)
    return new Response(null, { status: 413 });
  let data, track, revision, audio;
  try {
    data = await req.formData();
    track = timeline.parse(JSON.parse(data.get("timeline")));
    revision = z.coerce.number().int().positive().parse(data.get("revision"));
    audio = data.get("audio");
    if (
      !(audio instanceof File) ||
      !audio.size ||
      audio.size > 15 * 1024 * 1024
    )
      throw Error();
  } catch {
    return new Response(null, { status: 400 });
  }
  const job = {
    id,
    projectId,
    revision,
    durationMs: track.durationMs,
    aspect: track.aspect,
  };
  const stored = await env.OUTPUT.put(
    inputKey(job),
    await audio.arrayBuffer(),
    {
      onlyIf: { etagDoesNotMatch: "*" },
    },
  );
  if (stored || !(await env.OUTPUT.head(inputKey(job) + ".json")))
    await env.OUTPUT.put(inputKey(job) + ".json", JSON.stringify(track));
  return runner.submit(job);
}

export async function prepareStory(bucket, job) {
  const track = timeline.parse(
    await (await bucket.get(inputKey(job) + ".json")).json(),
  );
  const audio = await bucket.get(inputKey(job));
  if (
    !audio ||
    track.durationMs !== job.durationMs ||
    track.aspect !== job.aspect
  )
    throw Error("Missing media");
  const form = new FormData();
  form.set("id", job.id);
  form.set("timeline", JSON.stringify(track));
  form.set("audio", new Blob([await audio.arrayBuffer()]), "original");
  let bytes = audio.size;
  const images = [...new Set(track.scenes.map((s) => s.image).filter(Boolean))];
  for (let i = 0; i < images.length; i += 3) {
    await Promise.all(
      images.slice(i, i + 3).map(async (image) => {
        const visual = await bucket.get(
          "story-videos/" + job.projectId + "/visual/" + image,
        );
        if (!visual || (bytes += visual.size) > 32 * 1024 * 1024)
          throw Error("Unavailable visual");
        form.set(
          image,
          new Blob([await visual.arrayBuffer()], { type: "image/jpeg" }),
          image + ".jpg",
        );
      }),
    );
  }
  return form;
}
export const removeInputs = (bucket, job) =>
  bucket.delete([inputKey(job), inputKey(job) + ".json"]);
