import { Container } from "@cloudflare/containers";
import { privateMedia } from "./private.mjs";
import { manifest } from "./fixture.mjs";
const key = (id) => "benchmarks/" + id + ".mp4";
const missing = () => new Response(null, { status: 404 });
const worker = {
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
    const runner = ctx.exports.Renderer.getByName("benchmark");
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
    if (!job) return missing();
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
  defaultPort = 8080;
  sleepAfter = "45s";
  enableInternet = false;
  async normalize(bytes, mime) {
    return this.containerFetch("http://renderer/normalize", {
      method: "POST",
      headers: { "content-type": mime },
      body: bytes,
    });
  }
  async status(id) {
    return this.ctx.storage.get("job:" + id);
  }
  async submit(input) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const existing = await this.status(input.id);
      if (existing)
        return existing.aspect === input.aspect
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
      const first = job.state === "queued";
      const response = await this.containerFetch(
        "http://renderer/",
        first
          ? {
              method: "POST",
              body: JSON.stringify(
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
        await this.env.OUTPUT.put(key(id), bytes, {
          httpMetadata: { contentType: "video/mp4" },
        });
        job.state = "succeeded";
      } else {
        job.state = "running";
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
    if (["succeeded", "failed"].includes(job.state)) {
      job.elapsedMs = Date.now() - job.started;
      await this.destroy().catch(() => {});
      await this.ctx.storage.put("job:" + id, job);
      await this.ctx.storage.delete("active");
    } else {
      await this.ctx.storage.put("job:" + id, job);
      await this.schedule(5, "tick", id);
    }
  }
}
export default worker;
