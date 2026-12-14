import { outputKey, prepareStory, removeInputs } from "./dispatch.mjs";
import { Container } from "@cloudflare/containers";
import { privateMedia } from "./private.mjs";
import { manifest } from "./fixture.mjs";
const key = (id) => "benchmarks/" + id + ".mp4";
const missing = () => new Response(null, { status: 404 });
async function advance(env, renderId) {
  if (!env.APP_JOB_SECRET || !env.APP_ORIGIN) return;
  const origin = new URL(env.APP_ORIGIN);
  if (origin.protocol !== "https:") throw Error("Invalid app origin");
  const result = await fetch(origin.origin + "/api/story/advance", {
    method: "POST",
    redirect: "manual",
    headers: {
      authorization: "Bearer " + env.APP_JOB_SECRET,
      ...(renderId ? { "x-story-render": renderId } : {}),
    },
  });
  if (!result.ok) throw Error("Story dispatcher unavailable");
}
const worker = {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(advance(env));
  },
  async fetch(req, env, ctx) {
    const token = req.headers.get("authorization") ?? "";
    const encode = (s) => new TextEncoder().encode(s);
    const path = new URL(req.url).pathname;
    const privatePath = path.startsWith("/private/");
    const secret = privatePath ? env.MEDIA_SECRET : env.BENCHMARK_SECRET;
    const expected = encode("Bearer " + secret);
    if (
      !secret ||
      encode(token).length !== expected.length ||
      !crypto.subtle.timingSafeEqual(encode(token), expected)
    )
      return missing();
    const runner = ctx.exports.Renderer.getByName(
      privatePath ? "story-v1" : "benchmark",
    );
    if (path === "/private/wake" && req.method === "POST") {
      ctx.waitUntil(advance(env));
      return new Response(null, { status: 202 });
    }
    if (privatePath) return privateMedia(req, env, runner);
    if (req.method === "POST" && path === "/jobs") {
      if (
        !/^\d+$/.test(req.headers.get("content-length")) ||
        Number(req.headers.get("content-length")) > 1024
      )
        return new Response(null, { status: 413 });
      const result = manifest.safeParse(await req.json().catch(() => null));
      if (!result.success) return new Response(null, { status: 400 });
      return runner.submit(result.data);
    }
    const match = path.match(/^\/jobs\/([0-9a-f-]{36})(\/output)?$/);
    if (req.method !== "GET" || !match) return missing();
    const job = await runner.status(match[1]);
    if (!job || job.projectId) return missing();
    if (!match[2])
      return Response.json(job, { headers: { "cache-control": "no-store" } });
    if (job.state !== "succeeded") return missing();
    const object = await env.OUTPUT.get(key(job.id));
    return object
      ? new Response(object.body, {
          headers: {
            "content-type": "video/mp4",
            "cache-control": "private, no-store",
          },
        })
      : missing();
  },
};
export class Renderer extends Container {
  constructor(ctx, env) {
    super(ctx, env);
    if (env?.SCHEDULING === "durable-object") {
      // containers 0.3.7 forwards only legacy start options. Preserve its
      // single-flight startup, alarms and port checks, supplying the image
      // and size on every native start, including cold-start retries.
      this.container = new Proxy(ctx.container, {
        get(target, key) {
          if (key === "start")
            return (options) =>
              target.start({
                ...options,
                image: target.images.story,
                instance: "standard-3",
                enableInternet: false,
              });
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }
  }
  defaultPort = 8080;
  sleepAfter = "45s";
  enableInternet = false;
  async normalizePhoto(bytes, mime) {
    // After a rollout an inactive instance may still have a healthy state record.
    try {
      await this.startAndWaitForPorts(8080);
    } catch {
      return new Response("start container", { status: 503 });
    }
    const response = await this.containerFetch("http://renderer/normalize", {
      method: "POST",
      headers: { "content-type": mime },
      body: new Uint8Array(bytes),
    });
    if (!response.ok) {
      const reason = await response.text();
      if (response.status >= 500 && !(await this.ctx.storage.get("active")))
        await this.destroy().catch(() => {});
      return new Response(
        reason.includes("disconnected") ? "disconnected" : "rejected",
        { status: response.status },
      );
    }
    return new Response(await response.arrayBuffer(), {
      headers: {
        "x-width": response.headers.get("x-width"),
        "x-height": response.headers.get("x-height"),
      },
    });
  }
  async status(id) {
    return this.ctx.storage.get("job:" + id);
  }
  async cancelStory(projectId, id) {
    const active = await this.ctx.storage.get("active");
    if (!active || (id && active !== id)) return;
    const job = await this.status(active);
    if (job.projectId !== projectId) return;
    await this.ctx.storage.put("cancel:" + active, true);
    await this.destroy().catch(() => {});
  }
  async submit(input) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const existing = await this.status(input.id);
      if (existing)
        return existing.aspect === input.aspect &&
          existing.projectId === input.projectId &&
          existing.revision === input.revision
          ? Response.json(existing)
          : new Response(null, { status: 409 });
      if (await this.ctx.storage.get("active"))
        return new Response(null, { status: 409 });
      const job = { ...input, state: "queued", started: Date.now(), errors: 0 };
      await this.ctx.storage.put({
        active: input.id,
        ["job:" + input.id]: job,
      });
      await this.schedule(1, "tick", input.id);
      return Response.json(job, { status: 202 });
    });
  }
  async tick(id) {
    if ((await this.ctx.storage.get("active")) !== id) return;
    const job = await this.status(id);
    let stage = job.state === "queued" ? "startup" : "poll";
    try {
      if (Date.now() - job.started > 600000) throw Error("timeout");
      if (await this.ctx.storage.get("cancel:" + id)) throw Error("cancelled");
      const first = job.state === "queued";
      const response = await this.containerFetch(
        job.projectId && first ? "http://renderer/story" : "http://renderer/",
        first
          ? {
              method: "POST",
              body: job.projectId
                ? await prepareStory(this.env.OUTPUT, job)
                : JSON.stringify(
                    manifest.parse(
                      Object.fromEntries(
                        Object.keys(manifest.shape).map((k) => [k, job[k]]),
                      ),
                    ),
                  ),
            }
          : {},
      );
      if (!response.ok) throw Error("unavailable");
      const current = await response.json();
      if (!current || current.id !== id || current.state === "failed") {
        job.state = "failed";
        job.error = current ? "producer" : "restart";
      } else if (current.state === "succeeded") {
        job.metrics = current.metrics;
        stage = "transfer";
        const output = await this.containerFetch("http://renderer/output");
        if (
          !output.ok ||
          output.headers.get("content-type") !== "video/mp4" ||
          !Number.isSafeInteger(current.metrics.bytes) ||
          current.metrics.bytes <= 0 ||
          current.metrics.bytes > 64 * 1024 * 1024
        )
          throw Error("output");
        // Container proxies may omit Content-Length. Bound the stream by the
        // size measured by the producer and give R2 a known-length buffer.
        const bytes = new Uint8Array(current.metrics.bytes);
        let offset = 0;
        for await (const chunk of output.body) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        if (offset !== bytes.length) throw Error("incomplete");
        stage = "storage";
        await this.env.OUTPUT.put(
          job.projectId ? outputKey(job) : key(id),
          bytes,
          {
            httpMetadata: { contentType: "video/mp4" },
          },
        );
        job.state = "succeeded";
      } else {
        job.state = "running";
        if (
          Number.isInteger(current.progress) &&
          current.progress >= 0 &&
          current.progress <= 99
        )
          job.progress = current.progress;
        job.consecutiveErrors = 0;
        job.startupMs ??= Date.now() - job.started;
      }
    } catch {
      job.errors++;
      job.lastErrorStage = stage;
      job.consecutiveErrors = (job.consecutiveErrors ?? 0) + 1;
      if (job.consecutiveErrors >= 3 || Date.now() - job.started > 600000) {
        job.state = "failed";
        job.error = Date.now() - job.started > 600000 ? "timeout" : stage;
      }
    }
    if (await this.ctx.storage.get("cancel:" + id)) {
      job.state = "cancelled";
      if (job.projectId) await this.env.OUTPUT.delete(outputKey(job));
      await this.ctx.storage.delete("cancel:" + id);
    }
    if (["succeeded", "failed", "cancelled"].includes(job.state)) {
      if (job.projectId)
        await removeInputs(this.env.OUTPUT, job).catch(() => {});
      job.elapsedMs = Date.now() - job.started;
      await this.destroy().catch(() => {});
      await this.ctx.storage.put("job:" + id, job);
      await this.ctx.storage.delete("active");
      // Notify only after the result is readable. The scheduled check recovers
      // lost notifications. Do not block this object on the app reading it.
      if (
        job.projectId &&
        job.state !== "cancelled" &&
        this.env?.APP_JOB_SECRET
      )
        this.ctx.waitUntil(advance(this.env, id).catch(() => {}));
    } else {
      await this.ctx.storage.put("job:" + id, job);
      await this.schedule(5, "tick", id);
    }
  }
}
export default worker;
