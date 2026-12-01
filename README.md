# Thoughtjar — edge deployment

The app is deployed as a static React UI plus a same-origin edge worker at https://voicememo.harakumo.app. Deployment **184** performed the authorized migration and stopped the former server container. Deployment **185** preserves the home-screen icon and social preview. Accounts, database 27, bucket 15 and auth pool 21 are unchanged. The email form is collapsed at the bottom of the summary box; invalid reminder time hints are hidden.

Lint, TypeScript, 57 unit tests and packaged workerd integration checks pass. Live HTTP checks confirmed edge health, matching JS/CSS/font assets, unknown-share 404s, and protected APIs. Real microphone/account workflows and the delayed idle check are separate acceptance checks; no full authenticated production acceptance is claimed.

See [migration details and rollback](docs/EDGE-MIGRATION.md). The frozen known-good server rollback remains `.git/deployment/rollback-183/`.

---

# Thoughtjar — expanded memo tools

Deployment **183** is live at https://voicememo.harakumo.app. The live build ID matches the checked package. HTTP checks verified login, private-page redirects, signed-out rejection on audio/voice/Ask/delete routes, and 404 for an invalid share token.

The current release adds automatic save-on-stop, voice questions with exact supporting citations, OpenAI spoken playback, a local-day morning recap, calendar reminder exports, mood/energy labels on new notes, revocable public transcript links, and deletion of notes and individual drafts. Library search covers all transcripts; authenticated same-origin playback removes the browser-to-storage CORS dependency and reports loading timeouts.

Migration **003_delight** has been applied to the configured production database. The recap is prepared when the app opens, not delivered by a background scheduler. See [feature behavior and limits](docs/DELIGHT-FEATURES.md). Release validation: 50 automated tests, lint, TypeScript, production build, and HTTP smoke checks. Live microphone/browser acceptance remains a separate check.

The older release notes below are retained as history; this section and docs/DELIGHT-FEATURES.md supersede their deferred-feature statements.

---

# Recording and playback maintenance — 2026-11-30

Deployment **182** is live at https://voicememo.harakumo.app. Lint/typecheck, 28 tests, production build and HTTP smoke checks passed. Live HTTP checks confirmed the updated sign-in copy and private-page redirect. Real microphone/browser testing is still required.

The failed six-second test contained digital silence. Retrying now records a specific no-speech message. A separate sixteen-second attempt never reached Storage; its original must be saved again from the still-open recorder or a downloaded copy. Generated speech passed the configured real Storage upload/CORS/download, transcription, enrichment and all three draft transforms. These checks use generated speech, not a live microphone or an authenticated production browser session.

This release fixes the stopped-recorder grid, uploaded versus unsaved status, permission guidance, user-facing errors, WebM duration metadata (including local playback repair for older files), independent audio-link loading, detail prefetch, and sign-in mode copy/title. Metadata repair keeps original audio intact if it cannot repair a file. Ask remains deferred. New regression cases cover silent transcription and detail loading without storage signing.

# Thoughtjar — account and email update

The current source uses Harakumo email/password accounts. Sign-up, email verification, password reset, and sign-out-everywhere replace the shared passcode. Verified users can record, list, play, process, and transform only their own memos. A memo detail form emails its transcript, optionally including the summary, to one chosen recipient. No audio attachment or public audio URL is sent.

## Current setup

Harakumo MCP enabled auth pool **21** on project **96**, configured the sender name **Voice Memos**, and applied migration **002_accounts** to database **27**. `.env.local` has the pool ID. The existing server API key handles auth and email; provider credentials never reach the browser. Production auth settings are stored on the project by Harakumo.

Required server variables: `HARAKUMO_API_KEY`, `HARAKUMO_PROJECT_ID`, `HARAKUMO_DATABASE_ID`, `HARAKUMO_BUCKET_ID`, `HARAKUMO_AUTH_POOL_ID`, and `OPENAI_API_KEY`. `APP_PASSCODE` and `APP_SESSION_SECRET` are no longer used. Start locally with `npm run dev`. For other databases, `npm run migrate` applies both migrations and safely resumes an interrupted column addition.

**Existing recordings:** migration leaves their `owner_id` null. They are preserved but inaccessible through the account app. After the owner creates and verifies an account, an administrator must confirm that account's ID in Harakumo and assign the legacy recordings with parameterized SQL: `UPDATE memos SET owner_id = ? WHERE owner_id IS NULL`. Never assign them automatically to the first person who registers. Existing memo drafts follow their parent memo's ownership.

**Deployment:** deployment **179** is live at https://voicememo.harakumo.app with email/password accounts. Live HTTP checks confirmed the account form, signup and reset options, removal of the passcode endpoint, and rejection of signed-out private requests. Build a fresh package with `npm run deploy:prepare` before future deployments. Do not run the old passcode version after sharing the new app with other users, because it has no per-user filtering.

## Behavior and verification

Session cookies are httpOnly, SameSite=Lax, Secure in production, and last at most seven days. Each protected server entry verifies the token with Harakumo without caching, including revocation; provider outages deny access. Sign-out revokes all devices. No automatic refresh is implemented. Verification and reset codes are requested explicitly, and verification is required for memo access and email sending.

Email sends are plain text. A durable reservation prevents repeating a request ID, and each account can attempt ten sends per hour. A timeout may mean mail was sent but the response was lost; the UI asks the user to check the recipient's inbox before starting a new send. Failed/uncertain requests also count toward that limit. Harakumo's workspace quotas and suppression rules still apply. Sender uses `no-reply@harakumo.com`; no custom domain is needed.

Checks: `npm run check`, `npm test`, `npm run build`, and `npm run test:smoke`. Tests cover account boundaries, verification requirements, revoked/legacy tokens, secure cookie handling, private upload/playback/processing/draft access, and duplicate email reservations. Smoke checks do not send real mail. Actual signup, inbox delivery, and reset completion still require a person to exercise their account.

---

The following notes describe the earlier passcode release and remain as deployment/history reference. The account behavior above supersedes conflicting authentication instructions below.

# Thoughtjar

A private place to record a thought, replay it, and turn it into something useful. Built with create-t3-app, Next.js App Router, TypeScript, tRPC, and Tailwind. Harakumo stores the audio and SQLite rows; the server calls OpenAI directly.

P0 includes a passcode gate, live recording waveform, preview, signed uploads, transcript, title, summary, tags, exact pull-quote, and saved to-do / X / blog-outline drafts. Ask, embeddings, sharing, and digests are deferred until P0 is live.

## Run locally

Use Node 22.13+ (Harakumo runs Node 22) and npm. The repository includes a lockfile.

```sh
npm ci
npm run dev
```

Without credentials, `/login` displays the missing configuration. Builds and unit tests require no credentials. Recording and memo operations need a real Harakumo project and OpenAI key; there is no fake-data or local-storage persistence mode.

Create `.env.local` at the repository root. **All `.env*` files are gitignored.** Obtain a project-limited developer key from Harakumo Connect. Database and bucket IDs are numeric, not names.

```dotenv
HARAKUMO_API_KEY=
HARAKUMO_PROJECT_ID=
HARAKUMO_DATABASE_ID=
HARAKUMO_BUCKET_ID=
OPENAI_API_KEY=
APP_PASSCODE=
APP_SESSION_SECRET=
```

Use a passphrase of at least 12 characters and a random session secret of at least 32 characters. Generate the latter with `openssl rand -hex 32` and store it privately. Never use an email password. When working with an agent, enter credentials through its secure secret input, not chat.

Then initialize the remote schema and restart development:

```sh
npm run migrate
npm run dev
```

Migrations load `.env.local` using Next's environment loader. Every DDL statement is retry-safe; no batch transaction semantics are assumed. The schema ledger is recorded only after all statements succeed. This command accesses your remote Harakumo database even when run locally.

## Verify

```sh
npm run check
npm test
npm run build
npm run test:smoke
npm audit
```

Tests cover signed-session expiry and tampering, all private route boundaries, upload limits and signature parameters, quote fidelity, SQL parameter separation, and processing recovery using mocked external services. The production HTTP smoke test uses temporary synthetic secrets to exercise login, cookie issuance, page redirects, and logout without calling providers. These checks do not prove real microphone support, OpenAI access, Harakumo persistence, or deployment behavior.

## How it works

1. Unlock the app. A seven-day HMAC-signed httpOnly cookie protects page routes and every memo procedure. Production cookies are Secure; localhost development uses HTTP. Login has a global ten-attempts-per-minute limiter for the single container. It resets on process restart; a durable limiter is appropriate before expanding beyond this personal demo. Logout clears this browser’s cookie; a copied cookie remains valid until expiry. Rotating the session secret invalidates every session. This is the deliberately simple stateless passcode design from the brief, not an account/session-revocation system.
2. Record with `MediaRecorder` and a Web Audio waveform. WebM/Opus is preferred, with MP4/M4A and Ogg fallbacks when supported. Microphone access needs HTTPS or localhost. Recording stops at 15 minutes or near the 15 MiB cap.
3. Preview, then Save. The backend signs an upload for the exact Content-Type and byte count. The browser PUTs directly into private Storage. A failed upload or processing result keeps the local recording in memory for retry, download, or explicit upload as a new memo; reloading or discarding loses that unsaved copy.
4. Confirm awaits transcription and enrichment in the HTTP request. The UI shows progress. Audio is fetched from a signed GET, checked against the recorded size, and held only in memory. SQLite stores results. A compare-and-set processing lease prevents concurrent confirmations. A stalled memo can be retried after ten minutes (longer than the bounded processing timeouts), and an already-saved transcript is reused.
5. Playback links expire after an hour. Refresh audio link obtains another signed GET on demand. Only an actively open processing detail page polls; polling stops when ready/error, stale, or in the background. There are no keep-alive pings or detached workers.
6. Turn-into creates and saves drafts. The detail page retains each pending draft request ID until a successful response, preventing duplicate saved rows on transport retry while that page remains open. Overlapping requests with the same ID share the in-flight operation in the single Hobby container. New draft requests still make new OpenAI calls. Generated output is rendered as text, never HTML. X drafts are capped at 280 Unicode code points; review before posting (X's weighted counting may differ).

Upload retries reuse the same memo ID. Discard retains a cancellation marker, removes an unconfirmed upload row, and attempts to remove its object; confirmed recordings are kept for later. Closing the page abruptly or a failed cleanup can still leave abandoned uploads or orphaned objects. Discarded IDs and their known audio keys remain in `cancelled_uploads` for manual cleanup. A previously signed PUT remains usable until expiry, so a late upload can recreate an orphaned object. Use the Harakumo dashboard for manual cleanup after outstanding upload links have expired. The detail page can discard abandoned uploads or failed memos without a saved transcript.

The browser receives only signed object URLs, not provider credentials. Keys and providers stay in `src/server`. Raw provider errors and stack traces are not sent to the UI. SQL values use `?` parameters. Layout and tRPC recheck sessions even if the page proxy is bypassed.

## OpenAI models

Defaults are `gpt-transcribe` for transcription and `gpt-4o-mini` for enrichment and drafts. Override with `OPENAI_TRANSCRIPTION_MODEL` or `OPENAI_TEXT_MODEL` in the server environment. Models are centralized in `src/server/openai.ts`; the endpoint is fixed to `https://api.openai.com/v1`. No Harakumo AI Gateway calls are made.

The current [Audio Transcriptions reference](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create) lists `gpt-transcribe` as supported. Real account model access still needs to be tested. Development server logs include model usage and rough cost estimates for the defaults; they omit audio, transcripts, keys, and signed URLs. Estimates are not billing totals.

## Harakumo deployment

Create your own Hobby account, one project, one SQLite database, and one bucket. The setup agent does not create an account or contact Harakumo. Install/use the official CLI on a machine where you have authenticated, or use the dashboard. The commands below are setup instructions; the deployment status for the configured project is recorded at the end of this document.

```sh
harakumo projects create voice-memos
harakumo db create PROJECT_ID app --engine sqlite
harakumo storage create PROJECT_ID memos
```

Set `OPENAI_API_KEY`, `APP_PASSCODE`, and `APP_SESSION_SECRET` in **project → Environment**. Harakumo injects its project-scoped runtime key and the database/bucket IDs when exactly one of each exists. Run migrations using your local project-limited key before the first live use.

```sh
npm run deploy:prepare
harakumo deploy PROJECT_ID .git/deployment/package --dry-run
harakumo deploy PROJECT_ID .git/deployment/package
harakumo deploys PROJECT_ID
```

`deploy:prepare` runs lint, typecheck, tests, the production build, and the HTTP smoke test before packaging. It scans the compiled output for local environment values and rejects native binaries. The generated folder contains a compressed Next.js build, checksum manifest, public assets, and a runtime-only package/lockfile. Harakumo installs runtime dependencies for Linux, verifies and restores the build, then runs `next start` on `PORT`. No compilation runs inside the small hosting container. Run preparation again after each source change; do not deploy an old package.

This avoids the source-build container exits observed around five minutes in deployments 175–177. Production secrets remain runtime environment variables, not packaged files. The source build uses Webpack with one worker and memory optimizations; TypeScript checking remains enabled. The archive excludes build caches. Do not add static export configuration or a root worker/index.html.

**Redeploy after changing environment variables.** Pushing to GitHub alone does not deploy this app. See [Harakumo deployments](https://harakumo.com/docs/deployments), [database docs](https://harakumo.com/docs/databases), and [storage docs](https://harakumo.com/docs/storage).

On Hobby, the server sleeps after five idle minutes; the first visitor may see Harakumo's starting page. The container disk is wiped on sleep and deployment. All saved audio and data are remote. There is one server-app slot per person and a 100-awake-hours/month cap; do not run background keep-alive requests. Warm the live URL about 30 seconds before a camera demo.

## Live acceptance checklist

Still to perform with real credentials:

- Wrong passcode rejected; login survives refresh; logout blocks pages and API.
- Record 10–20 seconds in Chrome, save, and play from Storage; test Safari/MP4 too.
- Verify the pull-quote is an exact span of the transcript and each draft can be reopened.
- Disconnect during an upload/processing request; verify retry and recovery.
- Deploy, wait through a sleep or redeploy, and verify the original recording still plays.
- Verify cold and warm visits on the actual `*.harakumo.app` URL.

Do not start P1 Ask until those P0 checks pass live. Future embeddings will be computed directly with OpenAI; Harakumo's managed embedder is not a v1 dependency.

## Backup

Harakumo has no point-in-time restore. Use the database Connect page's Export control, or inspect `harakumo db --help` for the installed CLI's export command. The supported API workflow is also available through SDK 0.5: `hk.databases.exportSql(databaseId)` returns the SQL dump. Export blocks queries while it runs, so choose a quiet time and save the result outside the repository. Database exports do not contain Storage audio; back up those objects separately.

The supplied build brief is preserved in [docs/voice-memo-plan.md](docs/voice-memo-plan.md). Current implementation details above supersede its model and scaffold assumptions.

## Local implementation status

Local checks pass: lint/typecheck, 18 tests, production build, and production HTTP smoke. The precompiled deployment package also passed the smoke test after a fresh runtime-only dependency installation. Harakumo project 96 uses database 27 and bucket 15; the remote migration and idempotent rerun passed.

Deployment 178 is live at https://voicememo.harakumo.app. Its app started in approximately 90 seconds. Live HTTP checks confirmed the updated login navigation JavaScript, passcode login and session cookie, authenticated log, memo listing, and ranged playback of saved audio. The user previously confirmed recording locally and unlocking the live app. The new browser click flow has not been directly browser-tested, and a full sleep/wake cycle has not yet been verified.

Source deployments 175–177 failed around five minutes with container-exit errors; the precise hosting cause was not exposed. Future deployments should use `npm run deploy:prepare` and upload `.git/deployment/package` as described above, which removes compilation from container startup.

Qodo source reviews and a focused follow-up were collected. The large lockfile and binary favicon were excluded from full automated review. The reported missing lockfile was a snapshot exclusion, not an absent file. The last focused review reported that failed memos could not be discarded; the current server SQL explicitly permits `uploading` and `error` rows with no transcript, so that finding does not apply to the final implementation. The remaining operational caveat is best-effort Storage cleanup, described above; it requires live testing and occasional manual cleanup.
