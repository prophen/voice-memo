# Architecture

Thoughtjar runs in production as a static React UI with a same-origin edge worker (see [Live edge architecture](#live-edge-architecture)). The Next.js App Router implementation is kept as a fallback and for local development, and is described first. Client components record audio with MediaRecorder and call authenticated tRPC procedures. The server verifies each session with Harakumo, scopes SQL to the verified owner, signs private Storage URLs, and calls OpenAI directly.

```mermaid
flowchart LR
  Browser -->|account cookie and tRPC| Next[Next.js server]
  Browser -->|signed PUT| Storage[Harakumo private storage]
  Next --> Auth[Harakumo auth pool]
  Next --> DB[Harakumo SQLite]
  Next --> Storage
  Next --> AI[OpenAI transcription, text and speech]
```

Memo metadata and audio URL loading use separate requests. Storage slowness does not block the transcript. Processing remains an awaited request with a ten-minute database lease; there is no durable background worker. On the server-container host, the app sleeps when idle.

New WebM recordings receive duration metadata before upload. Older recordings are repaired only in an ephemeral browser playback copy when their metadata is missing. Originals remain intact. Playback object URLs are revoked on unmount.

## Expanded memo tools

Authenticated `/api/audio/[id]` serves original audio with byte-range support; the browser no longer reads a storage URL directly for playback. `/api/voice` accepts short question recordings and synthesizes spoken answers. Both verify the account. tRPC coordinates full-library evidence retrieval, daily recap caching, reminder extraction, sharing, and deletion. `/share/[token]` dynamically exposes only an explicitly shared memo's text; it never signs audio.

Transcript search for answers is batched across the owner's whole ready library. Every evidence quote is checked against its source before synthesis. Daily digests are cached by account, local day and a library fingerprint. No background scheduler or durable worker is introduced.

## Live edge architecture

The Vite SPA and its assets embed into `edge-dist/worker.js`. The worker runs shared tRPC and Web Request/Response handlers using request-scoped environment bindings, then serves static assets or client-route HTML. It needs no Function, container or separate API host. See [EDGE-MIGRATION.md](EDGE-MIGRATION.md) for build details and rollback.

```mermaid
flowchart LR
  UI[Static React UI] -->|same-origin cookie and tRPC| Worker[Edge worker]
  Worker -->|embedded assets| UI
  UI -->|signed PUT| Storage[Existing private Storage]
  Worker -->|streamed audio| UI
  Worker --> Auth[Existing Auth pool]
  Worker --> DB[Existing SQLite]
  Worker --> Storage
  Worker --> OpenAI[Direct OpenAI]
```
