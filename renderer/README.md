# Thoughtjar private story renderer

The staging Worker has separate credentials and Durable Objects for the bundled pulse benchmark and private story requests. Private jobs accept a validated timeline, audio bytes and project-scoped IDs for normalized scene images. The renderer never accepts arbitrary HTML or a remote asset URL. It has no direct access to the memo database. The container runs as an unprivileged user with outbound internet disabled. It receives no bucket credentials or Worker secrets.

## Run locally

Use Node 24.22+ or 26.12+, Docker with Linux amd64 support, and FFmpeg with ffprobe on the host. From this directory run `npm ci --ignore-scripts`, `npm test` and `npm run build`. The Cloudflare build compiles the Worker and builds the pinned container. For a standalone test run the following commands.

```sh
docker build --platform linux/amd64 -t thoughtjar-bench .
docker run --platform linux/amd64 --rm --network none --name thoughtjar-bench -d thoughtjar-bench
docker exec thoughtjar-bench curl -fsS -d '{"id":"3c9455b0-1c99-4aad-9dac-c90f2af5918e","version":1,"aspect":"portrait","fps":30,"durationMs":60000,"fixture":"pulse-60-v1"}' http://localhost:8080/
docker exec thoughtjar-bench curl -fsS http://localhost:8080/
```

Repeat the GET until the state is succeeded. Copy the MP4 with `docker cp thoughtjar-bench:/tmp/result.mp4 /tmp/pulse.mp4` and run `docker stop thoughtjar-bench`. Run `node --input-type=module -e 'import {verify} from "./verify.mjs"; console.log(verify("/tmp/pulse.mp4","portrait"))'` to check the streams and all 60 beats.

## Staging only

The /jobs routes require the BENCHMARK_SECRET bearer credential. The /private routes require a distinct MEDIA_SECRET. It is stored outside the checkout in the Git metadata directory under thoughtjar-staging.json, readable only by the local user. Keep this credential private. Deployment uses `cf deploy --secrets-file "$(git rev-parse --git-path thoughtjar-staging.json)" --message "Synthetic staging $(git rev-parse HEAD)"` with an authenticated Cloudflare CLI and a pre-created private thoughtjar-render-staging bucket.

Run `node benchmark.mjs https://thoughtjar-render-staging.nikema.workers.dev /path/to/existing/output-directory` for two billable sequential renders. Each POST to /jobs supplies a fresh UUID. Reusing that UUID with the same manifest returns the stored job. GET /jobs/{id} reads status and GET /jobs/{id}/output retrieves an authenticated MP4 after success. Only one active job is accepted. A lost renderer is failed and a new UUID is needed to retry. The single named Durable Object polls progress every five seconds, stops on three consecutive communication errors or a ten-minute deadline, and destroys the instance on completion. The current single-instance cap uses Cloudflare's legacy scheduling policy. Migrate before production orchestration.

The verifier checks the H.264 and AAC streams, 1,800 frames, 30 fps, dimensions, and each stream duration within 50 ms of 60 seconds. It detects the visual pulse from the disk edge and compares each onset against the decoded 8 kHz audio signal. GSAP completes the preceding repeat at integer seconds, so the next expansion first appears one frame later. The tolerance is one frame plus a single audio sample.

The Worker and R2 bucket outlive the render. Output keys use benchmarks/{id}.mp4. No public bucket domain is needed. Retire staging by deleting only those benchmark objects and the dedicated container application, Worker and empty bucket when no longer needed. The renderer has no production routing. The callback remains inactive until configured.

## Private media development

The private path is disabled unless a separate MEDIA_SECRET is configured. The app uses STORY_MEDIA_ORIGIN and STORY_MEDIA_SECRET on the server. Never reuse the benchmark key. A private PUT accepts a single JPEG, PNG or WebP up to 8 MiB. The container decodes at most 25 million pixels, rotates according to EXIF information, fits within 1600 pixels, then returns a metadata-free JPEG. Only that normalized copy is stored. References and scene visuals use distinct project-scoped prefixes. Migration 007 retires removed references and queues their object keys for deletion. Prior video exports retain their rendered pixels.

## Story templates

Template version 1 consumes only a checked projection of a storyboard. Scene IDs, crop position, one visual per scene, source captions and time ranges cross the render boundary. Private reference IDs, prompts, names, credentials and arbitrary URLs never enter the template. Scene cuts are hard boundaries on the original timeline. Gaps between caption cues remain silent visually. Invalid or empty tracks, missing visuals and unsupported revisions block export. Portrait and landscape share the same template, with a 10 percent title margin. The isolated browser preview receives inline JPEGs and seek positions from the original audio element. It has no same-origin permission. Browser font fallback may differ from the container's DejaVu Sans.

For offline integration validation build the Docker image from this directory, then bind mount smoke.mjs read-only to /app/smoke.mjs and run `node smoke.mjs` with networking disabled. The test renders six two-second MP4s with solid-color image fixtures and generated audio. It checks 60 frames of H.264 and an AAC stream for each style and orientation.


## Private benchmark and operations

Run the longer offline checks with the same smoke script and the --benchmark option. For an authorized billable staging test, create a new local output directory and run `node private-benchmark.mjs /absolute/output/directory --run-staging` from renderer. The script targets only the private staging Worker. It serializes a portrait illustration, landscape scrapbook and portrait captions test. It synthesizes a geometric graphic and an Ogg tone, checks anonymous denial, playback ranges, streams and duration, then removes the remote test files. Reuse the same output directory after interruption to resume the same jobs. A fresh directory spends a new set of jobs.

Check [operations](../docs/STORY-OPERATIONS.md) for flag behavior, credentials, callback configuration, storage cleanup and rollback. Keep the story-v1 Durable Object name stable across updates. Switching names while a job is active would orphan status lookups. Verify that both the Worker and Durable Object methods have rolled out before accepting work.
