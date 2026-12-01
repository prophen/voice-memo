# No-sleep migration: deployed edge app

The user explicitly authorized production deployment. Deployment **184** migrated https://voicememo.harakumo.app to an edge program and Harakumo confirmed it stopped the previous server container. Deployment **185** restores static home-screen and social-preview images. No account, auth pool, secret, database, bucket, or plan was changed.

## Artifact and commands

- `npm run edge:prepare`: lint, typecheck, unit tests, build the static UI and worker, then exercise the actual worker bundle in workerd with synthetic providers.
- `npm run edge:build`: build only. Output is `edge-dist/worker.js` with all static assets embedded; no sibling-asset service or undocumented `env.ASSETS` binding is assumed.
- `npm run edge:test`: run the packaged workerd integration suite. Uses in-memory SQLite and simulated Auth, Storage, OpenAI and Mail. Does not send email, create accounts, or touch real data.
- `npm run edge:dev`: serve the built worker at http://127.0.0.1:8787 using `.env.local`. This is local hosting but calls the configured real services; writes are real. It does not deploy.
- Existing `npm run dev`, `npm run build`, and Next deployment scripts remain available.

Only `edge-dist/` is the future upload root. It contains root `worker.js`, the first match in Harakumo's deployment recognition. It contains no `package.json`, Next server, `node_modules`, `.env`, or start script. The builder enforces the 10 MiB ceiling, scans client and worker output for local environment values, rejects server credentials/code in the client bundle, and records hashes and size under `.git/deployment/edge/`.

The UI uses the existing React components and styles through a small navigation adapter; Vite supplies the static build. Shared HTTP handlers under `src/server/http` serve the existing tRPC router, voice API and authenticated audio. Next Route Handlers are thin exports of the same implementation. Domain modules do not import `next/*`. `node:async_hooks` isolates each request's `env` bindings; no binding is written to global `process.env` and no singleton AI client retains another request's credentials. These Node imports, plus the existing digest fingerprint's `node:crypto`, request Harakumo's documented Node compatibility layer.

## Preserved behavior

The exact cookie remains `memo_account`, HttpOnly, Path=/, SameSite=Lax, Secure in production, with a seven-day lifetime. Remote verification is deliberately retained to honor sign-out-everywhere and revocation immediately. Accounts and resource IDs are unchanged. Browser auth stays same-origin; public Auth endpoints are not enabled. No client IP header is trusted or forwarded.

All current memo features remain: recording/waveform, title/summary/tags/quote, new-note mood/energy, draft transforms, reminders, email, Ask/citations, digest, sharing and deletion. Ask retains the current batched full-transcript retrieval; this hosting migration does not add embeddings. Shared links remain text-only to preserve the promise made when existing links were created. `/share/:token` and `/s/:token` both work in the SPA, with a public owner-independent read limited to the explicit share token. Revoked/missing links return 404 and are not cached. Audio and drafts remain private.

The requested email UI change is shared by Next and the SPA: **Email this memo** is now a native, keyboard-accessible collapsed disclosure at the bottom of the summary/quote/drafts box. Reminder time hints now require a literal matching quote from the transcript; `null`, `"null"`, missing and invented hints are hidden.

## Edge-specific changes

- The Harakumo server adapter uses small HTTPS fetch calls rather than bundling its Node SDK.
- Browser question recordings now presign and PUT directly to Storage. The API receives only a signed, expiring ticket bound to owner, key, MIME type and exact size (maximum 2 MiB), then transcribes the stored object. Invalid, tampered and foreign tickets are rejected. Temporary audio cleanup runs after transcription. An interrupted upload or failed cleanup can leave a private temporary object; manual cleanup of expired `questions/` objects may be needed, as with interrupted memo uploads.
- Original audio is streamed through the authenticated same-origin endpoint with bounded memory and byte ranges. It also handles a provider that ignores Range without buffering the whole recording. Storage signed URLs never enter the audio player.
- Digest day boundaries use `America/Los_Angeles`, including 23/25-hour DST days. Generation is on app open, explicit refresh, or returning focus on a new day; there is no digest interval, background cron, agent, function or keep-alive traffic. Existing recording-duration timers are browser capture controls only.
- Hashed assets use immutable one-year cache headers and ETags. HTML, API responses, audio and share pages use no-store. Embedded gzip bytes are marked as already encoded so workerd does not compress them a second time.
- Synthetic tests caught an internal proxy Host-header mismatch. The worker normalizes Host from the authoritative request URL before the shared origin check; cross-origin mutations remain rejected.
- Miniflare is a local test dependency, not a deployment platform or runtime dependency. Patched sharp/undici versions are pinned via overrides for local tooling.

## Verified locally

- Lint and TypeScript; 57 unit tests (including request environment isolation, exact cookie attributes, ticket tampering/owner/expiry, Pacific DST, reminder null handling, citation validity and audio ranges).
- Actual built worker running in workerd, with in-memory SQLite and mocked provider HTTP: static routing and caching, existing-cookie acceptance, all auth actions, revoke/logout/login, memo presign/process/read/search, old/new audio ranges, drafts and deletion, reminder extraction, one email request, public sharing/revocation, Ask, digest cache reuse, question upload/transcription, TTS and note deletion.
- Asset size and secret scanning. No unbundled npm imports, no `next/*` in server domain code.

These tests prove runtime and request-contract compatibility, not real email delivery, live microphone quality, or Harakumo's production CPU/wall-clock limits.

## Cutover gates still outstanding

The user subsequently authorized deployment. The production edge classification and immediate HTTP checks passed. Remaining real-account/microphone and delayed idle acceptance checks must still be reported separately; there was no spare-project spike. The original acceptance gates are retained below:

1. After explicit deployment authorization, deploy the artifact to the agreed preview/spare project if available; verify the log says edge program and Node compatibility accepts the imports.
2. Exercise existing-account session continuity and the real signup/verification/reset flow with an authorized test mailbox. Do not reset or recreate the owner's account. Real email tests require the recipient and test messages to be authorized.
3. Check real microphone capture, old and new playback, question transcription/TTS, mail and all current memo operations. Test a near-15-MiB recording and a large library against the 50 ms Hobby CPU limit and unconfirmed wall-clock limits. Model/network waits are excluded from CPU time, but memory copies and JSON processing are not.
4. Deploy to existing project 96 only when authorized. Do not create new data resources or change secrets. Run the live API and session checks immediately.
5. Leave the app entirely idle for 20+ minutes, then record cold/warm TTFB and confirm the first document is the app, without a container starting page. Until then, no measured no-sleep claim is made.

## Rollback

The frozen pre-migration deployment package is `.git/deployment/rollback-183/`, copied before any changes. Its build ID is `PsYxno9Rq3T1jfxerB0aL`; `production-build.tar.gz` SHA-256 is `e1769b157267ccf9ed983cb7befddd53f3f74278f5cba9b463a336594b3d765f`.

After an authorized cutover, rollback is `harakumo deploy 96 .git/deployment/rollback-183 --message 'Restore known-good deployment 183'`. This artifact has no worker entrypoint and restores the known-good server app; sleeping returns. Database 27, bucket 15, pool 21 and session cookies remain compatible. Never delete the project or data resources as rollback.

### iPhone sign-in follow-up — deployment 186

After a reported iPhone login failure, authentication actions and remote token
verification now prefer the existing pool-scoped HARAKUMO_AUTH_CLIENT_SECRET.
The API key remains a fallback for older local configurations. No credentials
were rotated and no account or memo data changed. Login errors now distinguish
invalid credentials from upstream authorization/service failures; raw provider
messages and personal data are never logged. The original screenshot alone
cannot establish whether its failure was bad credentials or service access.

Validation: lint/typecheck, 58 tests, and packaged workerd integration passed.
Production deployment 186 is ready on edge; a nonexistent diagnostic account
returns the expected invalid-credentials message and health passes. A successful
login with the owner's credentials and an actual iPhone remains unverified.

### Tap-to-talk and reading space

Talk creates/resumes a Web Audio context directly in the tap handler, records a
question, and finishes after 1.6 seconds of silence following sustained speech.
Initial silence cancels after ten seconds; questions are capped at one minute.
Done speaking provides a manual fallback. Microphone tracks stop before upload,
retrieval, and automatic spoken playback. Stop cancels pending client requests
and prevents delayed answers from starting; hiding the page or unmounting also
releases recording/playback resources. Server work already in progress may finish.

Follow-ups include up to six question/answer exchanges kept only in page memory.
History is bounded and used for reference resolution, never accepted as citation
evidence. New conversation clears it. Typed questions and manual Listen remain.
Answers, sources, dates, quotes and audio captions have separate spacing; source
dates use their own line and longer questions wrap in a textarea.

Validation: lint/typecheck, 68 tests (including mocked browser audio lifecycle,
silence/manual finish/cancellation, history bounds and citation grounding), and
packaged workerd integration passed. These checks do not replace physical iPhone
testing; microphone sensitivity and OS audio interruptions vary by device.

### GPT-Live voice replacement

The Talk button now uses GPT-Live 1.1 over browser WebRTC. An authenticated,
same-origin POST /api/live exchanges the SDP offer using the server-only OpenAI
key. The server fixes the model/instructions/client delegation and validates the
voice; it returns only session ID and SDP answer. Recording storage is disabled
with store:false. Session creation has a per-isolate, per-owner burst limit.

Live speech replaces the recording/upload/transcription/TTS pipeline for Talk.
Client delegation uses timestamped input/output captions to query the existing
authenticated memo search, then supplies bounded commentary with the matching
delegation ID. Sources still come from validated memo quotes. New user fragments
cancel stale in-flight lookup results. Caption history is bounded in page memory;
provider session context handles live follow-ups. The full-duplex microphone stays
on until muted/ended; UI states this explicitly. End stops mic/playback immediately
and requests session.close, waiting up to five seconds for finalization before
releasing the peer. Hiding the page, navigation, disconnect, and a 15-minute cap
also clean up resources. No database migrations or new hosting services.

Marin is the default; the conversation selector offers ten supported voices.
Manual Listen/digest speech also defaults to Marin rather than Coral.

Validation: 69 tests, lint/types, packaged workerd integration (including Live
session routing/auth/CSRF), and a real GPT-Live 1.1 WebSocket startup followed by
confirmed session.closed. The connection probe used no personal memos or audio.
Physical iPhone WebRTC playback and perceived voice quality remain unverified.
References: https://developers.openai.com/api/docs/guides/voice-webrtc,
https://developers.openai.com/api/docs/guides/live-delegation,
https://developers.openai.com/api/docs/guides/live-conversations.
