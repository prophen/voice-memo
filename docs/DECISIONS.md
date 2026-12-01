# Deployed no-sleep migration

Use one edge worker with embedded static assets, retaining tRPC and all current data resources. Keep remote session verification for immediate revocation. Keep the Next build and a frozen deployment-183 artifact for rollback. The migration brief alone did not authorize deployment; the user subsequently explicitly authorized the production edge cutover. Shared-link audio and embeddings are not introduced as part of this hosting change; existing share links remain text-only. See EDGE-MIGRATION.md for verified behavior and outstanding live gates.

# Current release decisions

The requested feature expansion supersedes the earlier maintenance scope below. Use batched transcript evidence retrieval with exact-quote and source-ID validation, keeping current owner-scoped SQLite and direct OpenAI calls. Generate morning recaps on app open with a persistent text cache rather than adding a scheduler to the sleeping Hobby container. Require deliberate public-link creation and make links revocable. Route playback through the authenticated server so browser CORS cannot block duration repair. Use an atomic deletion trigger and retryable recording cleanup.

# Decisions

## 2026-11-30 — Preserve current application and account boundaries

Keep the existing Next.js server app, private Harakumo storage, SQLite ownership checks and direct OpenAI calls. This maintenance task does not add Ask, new account flows or a hosting migration.

## 2026-11-30 — Diagnose before changing model or credentials

The reported six-second failed memo decoded to digital silence and OpenAI returned an empty transcript. The production OpenAI environment key is present. Generated speech passed real Storage PUT/CORS/GET, transcription, summary and three transforms using the configured services. The separate sixteen-second upload had no object in Storage. No evidence justified replacing the model or key. A browser network failure cannot be retroactively attributed to a specific cause from these logs.

## 2026-11-30 — Accurate recording state and duration

Show uploaded state independently from processing success. Explain silent input and microphone prompts. Repair new WebM duration metadata with @fix-webm-duration/fix; repair old files only in a local playback copy. Preserve original audio on metadata repair failure. Show the recorded duration separately from the native player's elapsed counter.

## 2026-11-30 — Separate playback from metadata

Audio signing no longer blocks memo details. Fetch audio links separately and prefetch memo details when a library link is focused or hovered. This does not remove hosting cold starts or account-verification latency.

## Review limitations and follow-up

The maintenance Qodo review had incomplete coverage: its filtered snapshot omitted build scripts, the lockfile, public assets and binary fonts. Local deployment preparation succeeded with those files present. Its failed-memo discard finding conflicts with the current SQL, which permits both uploading and error rows without a transcript. Remaining pre-existing concerns are the shared per-process sign-in attempt limiter, best-effort orphaned Storage cleanup after discard, and local sign-out remaining active when remote revocation fails. These are separate from this recording maintenance release and are not claimed fixed.

The post-deploy launch scan still requests public Privacy/Terms/About/Contact pages. Those pre-existing public-launch requirements are outside this recording bug-fix release. Its password-eye check is a false negative for the existing text-labeled Show password / Hide password button. No browser layout or live microphone acceptance is claimed from the HTML-only launch scan.
