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
