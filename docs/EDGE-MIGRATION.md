# Edge runtime

Thoughtjar runs in production as a static React UI plus one same-origin edge worker. This replaced an earlier Next.js server container, which slept after five idle minutes and showed visitors a starting page on the next request. Accounts, data, storage and session cookies carried over unchanged.

## Build and commands

- `npm run edge:prepare`: runs lint, typecheck and unit tests, builds the static UI and the worker, then runs the built worker bundle in workerd against synthetic providers. Run this before every deploy.
- `npm run edge:build`: build only. The output is `edge-dist/worker.js`, with every static asset embedded in it. It doesn't rely on a separate asset service or an `env.ASSETS` binding.
- `npm run edge:test`: runs the packaged workerd integration suite with in-memory SQLite and simulated Auth, Storage, OpenAI and Mail. It doesn't send email, create accounts or touch real data.
- `npm run edge:dev`: serves the built worker at http://127.0.0.1:8787 using `.env.local`. It calls your real configured services, so writes are real.
- `npm run dev`, `npm run build` and the Next.js deployment scripts still work.

`edge-dist/` is the upload root. It contains `worker.js` at its root and no `package.json`, Next server, `node_modules`, `.env` or start script. The builder enforces a 10 MiB limit, scans the client and worker output for local environment values, rejects server credentials or server code in the client bundle, and records hashes and sizes under `.git/deployment/edge/`.

The UI reuses the same React components and styles through a small navigation adapter, and Vite produces the static build. Shared HTTP handlers under `src/server/http` serve the tRPC router, the voice API and authenticated audio. The Next.js route handlers are thin exports of the same code, and domain modules don't import `next/*`. Each request gets its own `env` bindings through `node:async_hooks`. Nothing is written to the global `process.env`, and no shared AI client keeps another request's credentials. These Node imports, along with `node:crypto` for the digest fingerprint, rely on the host's Node compatibility layer.

## Behavior carried over

- The session cookie is still `memo_account`: `HttpOnly`, `Path=/`, `SameSite=Lax`, `Secure` in production, and valid for seven days.
- Sessions are still verified remotely on every request, so sign-out everywhere and revocation take effect immediately.
- Browser auth stays same-origin, and the auth provider's public endpoints stay disabled. The worker never trusts or forwards a client IP header.
- Every memo feature works as before.
- Share links stay text-only. `/share/:token` and `/s/:token` both resolve, and a public read is limited to that one token. Revoked or missing links return 404 and aren't cached. Audio and drafts stay private.

## Edge-specific changes

- The Harakumo adapter makes small HTTPS fetch calls instead of bundling the Node SDK.
- **Voice question uploads:** the browser uploads question recordings straight to Storage using a presigned URL. The API receives only a signed, expiring ticket tied to the owner, storage key, MIME type and exact size (2 MiB at most), and rejects invalid, tampered or foreign tickets. The temporary audio is deleted after transcription. If an upload is interrupted or cleanup fails, a private temporary object can be left behind, so expired `questions/` objects may occasionally need manual cleanup.
- **Audio playback:** original audio streams through the authenticated same-origin endpoint with bounded memory and byte-range support. This still works when the storage provider ignores Range requests. Signed storage URLs never reach the audio player.
- **Daily recap timing:**
  - Day boundaries use `America/Los_Angeles`, including the 23- and 25-hour daylight-saving days.
  - Recaps are generated when the app opens, when you refresh, or when the page regains focus on a new day.
  - There are no cron jobs, background workers or keep-alive requests.
- **Caching:** hashed assets get immutable one-year cache headers and ETags. HTML, API responses, audio and share pages use `no-store`. Embedded gzip bytes are marked as already encoded so they aren't compressed twice.
- **Host header:** the worker takes the Host from the request URL before the same-origin check, which fixes a mismatch caused by an internal proxy. Cross-origin mutations are still rejected.
- **Local-only tooling:** Miniflare is a local test dependency only. Patched sharp and undici versions are pinned through `overrides`.

## Later changes

- **Auth credential:** sign-in and token verification use the pool-scoped `HARAKUMO_AUTH_CLIENT_SECRET` when it's set, and fall back to `HARAKUMO_API_KEY`. Login errors now tell invalid credentials apart from upstream service failures. Raw provider messages and personal data are never logged.
- **Live voice (Pip):** the Talk button connects to GPT-Live over browser WebRTC.
  - **Session setup:** an authenticated, same-origin `POST /api/live` exchanges the SDP offer using the server-only OpenAI key. The server fixes the model, instructions and delegation settings, validates the chosen voice, and returns only the session ID and SDP answer.
  - **Native setup:** release the updated Worker separately before enabling iPhone calls (no migration or new client key). `POST /api/mobile/v1/live` requires a verified bearer session and JSON `{ "sdp": "<offer>", "voice": "cedar" }` (voice optional, defaults to `marin`; 65,000 bytes maximum). A 201 returns `{ "session": { "id": "..." }, "transport": { "sdp": "<answer>" } }`. Web and mobile share six starts per minute per owner per Worker instance and the daily model quota. A 429 means wait; 401/403 require sign-in or verification. Use the bearer-authenticated `/api/mobile/v1/memos/ask` for delegated lookups.
  - **Data and limits:** provider-side storage is disabled with `store: false`. Each owner has a burst limit on new sessions.
  - **Memo lookups:** Pip passes questions back to the authenticated memo search, and its answers cite only validated memo quotes.
  - **Ending a session:** End stops the microphone and playback immediately. Hiding the page, navigating away, a disconnect, or the 15-minute limit also release all resources.
  - **Voices:** Marin is the default, and ten voices are available.
- **Memo deletion resets Pip** (deployment 209): deleting a memo closes the active voice session, ignores pending typed answers from the old conversation, and filters history against current memo sources. Voice lookups send only the latest user question.
- **Weekly jar recorder:** the recorder card puts the jar beside the controls. Each memo this week is a firefly in the jar, newest brightest, and uploads that never finished processing flicker. While recording, the jar shows only the live waveform. Past weeks sit on a shelf above the memo log and filter it to that week. `memos.timeline` returns each memo's date and retry state (up to 5,000), and `memos.list` accepts a `range`.

## Verification

Automated coverage:

- Lint and typecheck.
- Unit tests for:
  - Request environment isolation and exact cookie attributes.
  - Ticket tampering, ownership and expiry.
  - Pacific daylight-saving days and reminder edge cases.
  - Citation validity and audio byte ranges.
  - Live session routing, auth and CSRF.
- The built worker running in workerd against mocked providers, covering:
  - Routing, caching and every auth action.
  - Memo upload, processing and search; audio ranges; drafts and deletion.
  - Reminders, email, sharing and revocation.
  - Ask, digest caching, question transcription, speech and note deletion.

These tests prove runtime and request-contract compatibility. They don't prove real email delivery, microphone quality on specific devices, or the host's production CPU and wall-clock limits.

## Rollback

**To an earlier edge build** (for a bad release): check out the last good commit and run:

```sh
npm run edge:prepare
harakumo deploy <project-id> edge-dist
```

`harakumo deploys <project-id>` lists recent deployments if you need to find when the last good one went out.

**To the Next.js server runtime** (if the edge runtime itself is the problem): run:

```sh
npm run deploy:prepare                       # checks, builds and packages into .git/deployment/package
harakumo deploy <project-id> .git/deployment/package --dry-run
harakumo deploy <project-id> .git/deployment/package
```

The package has no `worker.js`, so Harakumo runs it as a Node server (`next start`). A copy of the last server package from before the cutover was also kept locally under `.git/deployment/`. That copy isn't in the repository.

The database, bucket, auth pool and session cookies work with both runtimes, so a rollback never requires deleting or recreating data resources, and signed-in users stay signed in. On the server runtime, the app goes back to sleeping when idle, so the first visit after a quiet period shows a starting page.
