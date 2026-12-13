import { normalizeUpload } from "./normalize.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import {
  copyFile,
  writeFile,
  mkdtemp,
  rm,
  stat,
  readFile,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createRenderJob, executeRenderJob } from "@hyperframes/producer";
import { manifest, dimensions, composition } from "./fixture.mjs";

let active;
const file = "/tmp/result.mp4";
const metric = async (path) =>
  Number(await readFile(path, "utf8").catch(() => NaN)) || null;
async function render(job) {
  const dir = await mkdtemp("/tmp/pulse-");
  const started = Date.now();
  const cpu = async () =>
    Number(
      (await readFile("/sys/fs/cgroup/cpu.stat", "utf8").catch(() => "")).match(
        /usage_usec (\d+)/,
      )?.[1],
    );
  const startCpu = await cpu();
  let disk = 0;
  const sample = () => {
    disk = Math.max(
      disk,
      Number(
        execFileSync("du", ["-sk", "/tmp"], {
          stdio: ["ignore", "pipe", "ignore"],
        })
          .toString()
          .split(/\s/)[0],
      ) * 1024,
    );
  };
  const timer = setInterval(() => {
    try {
      sample();
    } catch {
      /* transient files */
    }
  }, 2000);
  try {
    await writeFile(dir + "/index.html", composition(job.aspect));
    await copyFile("node_modules/gsap/dist/gsap.min.js", dir + "/gsap.min.js");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.18*sin(2*PI*660*t)*lt(mod(t\\,1)\\,0.12):s=48000:d=60",
      dir + "/pulse.wav",
    ]);
    const task = createRenderJob({
      fps: 30,
      quality: "standard",
      format: "mp4",
      workers: 2,
    });
    await executeRenderJob(task, dir, file);
    const { streams, format } = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        file,
      ]),
    );
    const [width, height] = dimensions(job.aspect);
    const video = streams.find((s) => s.codec_type === "video"),
      audio = streams.find((s) => s.codec_type === "audio");
    const bytes = (await stat(file)).size;
    if (
      video?.codec_name !== "h264" ||
      video.width !== width ||
      video.height !== height ||
      video.r_frame_rate !== "30/1" ||
      audio?.codec_name !== "aac" ||
      Math.abs(Number(format.duration) - 60) > 0.05 ||
      bytes > 64 * 1024 * 1024
    )
      throw Error("Unexpected output");
    try {
      sample();
    } catch {
      /* temporary files may disappear */
    }
    job.metrics = {
      renderMs: Date.now() - started,
      bytes,
      cpuMs: ((await cpu()) - startCpu) / 1000 || null,
      peakMemoryBytes: await metric("/sys/fs/cgroup/memory.peak"),
      sampledTmpBytes: disk,
    };
    job.state = "succeeded";
  } finally {
    clearInterval(timer);
    await rm(dir, { recursive: true, force: true });
  }
}
createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/normalize")
    return normalizeUpload(req, res);
  if (req.method === "POST") {
    let data = "";
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 1024) return res.writeHead(413).end();
    }
    let input;
    try {
      input = manifest.parse(JSON.parse(data));
    } catch {
      return res.writeHead(400).end();
    }
    if (active?.state === "running" && active.id !== input.id)
      return res.writeHead(409).end();
    if (active?.id !== input.id) {
      active = { ...input, state: "running" };
      render(active).catch((error) => {
        console.error(String(error).slice(0, 600));
        active.state = "failed";
      });
    }
  } else if (req.url === "/output" && active?.state === "succeeded") {
    res.writeHead(200, {
      "content-type": "video/mp4",
      "content-length": active.metrics.bytes,
    });
    return createReadStream(file).pipe(res);
  }
  res
    .writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify(active ?? null));
}).listen(8080, "0.0.0.0");
