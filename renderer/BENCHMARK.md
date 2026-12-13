# Synthetic staging run • 2026-12-13

The standalone [staging Worker](https://thoughtjar-render-staging.nikema.workers.dev) serves authenticated requests only. No app deployment, production database change, real memo, provider call or public video link was involved.

| Resource | Revision |
| --- | --- |
| Renderer source | `354e1eba2fcf72fc90e63a39a293effb2c861106` |
| Worker version | `ed8f81a8-b34c-4f5b-9f76-00b13b9c7380` |
| Container application | `a034144f-0390-431b-ab1d-e03064705b01` |
| Image digest | `sha256:a083edfe8b039d13b8a21fd98d3a38c9d82b75fcdfa1dc0b8ad45c9795278926` |
| R2 bucket | `thoughtjar-render-staging`, managed domain disabled, zero custom domains |

One standard-3 instance (2 vCPU, 8 GiB memory, 16 GB disk) ran each job in dfw17. The Worker destroys it between runs. Startup is the time from acceptance through the first successful status response, including scheduling and provisioning. Render time is measured inside the container. Elapsed time includes coordination and storage. The input is a generated 60-second WAV paired with an animated counter. The media tests do not establish performance for illustration-heavy projects.

Two early portrait attempts failed after 147.1 and 129.2 seconds. The first included a 27.6-second startup with one retry. The second still returned the previous Worker's generic failure code immediately after rollout. Those attempts did not identify the exact transfer failure. The revised Worker no longer relies on the proxy preserving Content-Length. It bounds and checks received bytes against the producer's measured size before the R2 write. Tests simulate a truncated transfer, duplicate submission, timeout and container restart. Live checks exercise duplicates, contention, invalid manifests, authenticated download, anonymous denial and fresh starts.

The staging limit remains one minute and one simultaneous job. The deadline is ten minutes. The proposed three-minute public limit still needs realistic templates, images and repeat samples. Cold starts and rendering take long enough to require durable asynchronous jobs. Keep the private transfer size cap and migrate to streaming multipart storage for larger exports before increasing limits.

## Successful runs

| Measure | Portrait | Landscape |
| --- | ---: | ---: |
| Job | `12793c27-f474-4b45-8bd0-044ea1113b31` | `4578ba60-ce46-42b3-8220-895cd2d4b625` |
| Dimensions | 1080 × 1920 | 1920 × 1080 |
| Startup (s) | 2.578 | 7.502 |
| Render (s) | 115.232 | 113.087 |
| End to end (s) | 123.344 | 123.035 |
| Container CPU (s) | 149.668 | 143.801 |
| Output (bytes) | 4,103,565 | 4,077,271 |
| Sampled peak memory (bytes) | 1,312,501,760 | 1,333,665,792 |
| Sampled peak disk (bytes) | 1,318,592,512 | 1,223,643,136 |
| Sampled peak /tmp (bytes) | 203,534,336 | 204,656,640 |

Cloudflare GraphQL containersMetricsAdaptiveGroups supplied sampled memory and disk maxima because the container did not expose memory.peak. Query windows were 16:01:47–16:03:53 and 16:03:53–16:06:00 UTC. The producer sampled /tmp every two seconds. These samples can miss short spikes. Through 16:06:10 UTC the account usage dataset for this application reported 501.56 CPU seconds, 3,644,262,570,787 allocated memory byte-seconds, 6,787,968,000,000 allocated disk byte-seconds and 24,610,984 transmitted bytes including failed attempts. These are usage inputs subject to reporting lag, not an invoice.

Both downloads had 1,800 H.264 frames at 30 fps and 60.000 seconds of video with 60.010 seconds of AAC audio. All 60 visual pulses matched the audio within 33.21 ms per export. No accumulating drift was observed. The landscape and portrait frames were visually inspected. The container returned to inactive after the second run. The Worker, private bucket and authenticated outputs remain available for staging.

## Private story pipeline • 2026-12-13

The [private staging renderer](https://thoughtjar-render-staging.nikema.workers.dev) runs source `02d46b7e5b73dcb1f04e4fb1b27b4143692aaad7`, Worker version `75dafb20-18d4-4caf-9191-c532e85dc3aa`, application `a034144f-0390-431b-ab1d-e03064705b01`, container image `sha256:a7011b5a0a8eba198cb59e8edaaf9520439deecf0762c86419d933d371afa212`. The original benchmark Durable Object did not recognize a new RPC method during rollout. These upload attempts failed before a render was accepted. The private routes now use a separate stable story-v1 object. No app credential or callback origin was configured on staging.

Each job used an Ogg tone, a caption every five seconds with a one-second gap, and a geometric JPEG where a visual was required. The test submitted to the private renderer directly. It verified anonymous denial, a 16-byte partial download, declared size against received bytes, H.264 dimensions, frame count, AAC, A/V duration difference under one frame and deletion followed by 404. Local Chrome played the downloaded files and sought near the end. Sampled frames showed the captions and the gap. These single-scene synthetic fixtures give a baseline. They do not measure a typical multi-photo workload.

| Style and format | Seconds | Frames | AAC seconds | Render seconds | End to end seconds | CPU seconds | MP4 bytes | Estimated compute |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Illustrated portrait | 15 | 450 | 15.018 | 52.981 | 55.903 | 49.147 | 1,146,037 | $0.00216 |
| Scrapbook landscape | 60 | 1,800 | 60.010 | 134.673 | 141.648 | 171.060 | 2,350,836 | $0.00641 |
| Caption Story portrait | 180 | 5,400 | 180.010 | 362.023 | 370.180 | 525.316 | 11,420,552 | $0.01832 |

The dfw17 sample windows on December 13 UTC were 16:48:00–16:49:07, 16:49:07–16:51:42 and 16:51:42–16:58:17. The observed peak memory in order was 1,306,181,632, 1,552,437,248 and 2,903,195,648 bytes. Peak disk was 1,215,205,376, 1,512,235,008 and 2,739,343,360 bytes. The measured job IDs were `b756c1fb-a5cf-4398-9898-c52e33bdff5c`, `bf2d97dd-9742-43d0-aa62-f46273abdbb7` and `7043df6e-42de-4360-a80c-cdc715c58a0d`. After the third export both staging instances reported inactive. Authenticated GETs for all three outputs and corresponding visual paths returned 404. The Worker and bucket remain provisioned.

Estimated incremental compute uses [Cloudflare's published rates](https://developers.cloudflare.com/containers/pricing/) for a standard-3 instance. Multiply measured CPU seconds by $0.000020, then add elapsed seconds times the sum of 8 GiB at $0.0000025 and 16 GB at $0.00000007. Job elapsed time approximates allocation time. This excludes upload normalization before submission, idle time, allowances, R2, Worker, network and OpenAI charges. No cost column represents an invoice. Sampled maxima come from Cloudflare GraphQL and can miss short spikes.

Offline long renders passed at 15 and 60 seconds. The local Docker runtime stopped during the 180-second attempt. In a separate disconnected original-audio check, five one-second windows at 1, 10, 20, 30 and 40 seconds from the public sample and exported AAC had peak normalized correlation above 0.9998 at zero lag when decoded to mono 8 kHz and searched within ±100 ms. Chrome at 390 and 1280 CSS pixels played the 42.986-second file through the packaged app with mocked storage and opened the sandboxed preview without horizontal overflow.

The app was tested in workerd with synthetic external services, including a feature-off rehearsal that blocked new jobs while preserving download and revocation. The approved live OpenAI checks were separate. No Harakumo app, database or production deployment was changed. A connected staging app and verification of the Hobby CPU ceiling remain release checks. See [operations](../docs/STORY-OPERATIONS.md).
