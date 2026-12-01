# Memo features

This change keeps the existing recorder, waveform, transcription, titles, summaries, tags, quotes, and text drafts. Stopping a normal recording now saves and processes it immediately. Very quiet recordings still stop at preview so the user can check the microphone. Failed uploads retain their local recording and retry/download controls.

## Using the additions

- **Ask your memos:** type a question or record one (up to 60 seconds). The server examines excerpts from up to 96 recent processed memos, with a maximum of 12,000 characters per memo and a 96,000-character input budget, and returns an answer with links and verbatim supporting quotes. Listen generates OpenAI speech; browsers may require pressing play. Relative dates use the browser timezone.
- **Morning rewind:** automatically prepares yesterday's recap when opening the library, and refreshes at the next local day while the page is open. Includes possible loose threads and citations. Listen produces audio. Text is cached by account, local day, and library fingerprint. There is no background notification, scheduled email, or audio autoplay while the app is closed.
- **Calendar reminders:** extract an action, review its title, choose a local date/time, and download an RFC 5545 calendar event with a ten-minute alarm. Dates are deliberately not guessed when the recording is ambiguous. Import the file into a calendar to schedule it.
- **Mood and energy:** new recordings receive tentative labels based on transcript wording, displayed with exact quotes in the library. Existing recordings retain their original metadata.
- **Public links:** opt-in links expose only one memo's title, summary, exact quote, and transcript. The share control explains this before publishing. Original audio and drafts stay private. Revoking or deleting a memo invalidates future requests to its link; copies already saved by a recipient cannot be recalled.
- **Delete notes and drafts:** detail views include separate confirmation controls. Deleting a memo atomically removes drafts and email records, invalidates cached digests, and leaves a cancellation marker to prevent an upload retry recreating it. Audio storage cleanup is retryable and failures are shown explicitly.
- **Library search:** searches titles, tags, summaries, and complete transcripts across all pages, scoped to the signed-in owner.
- **Playback:** authenticated same-origin audio endpoint fetches a fresh storage URL server-side and supports byte ranges. Browser duration repair now uses that same endpoint. Loading failures and a 45-second timeout are visible.

## Deployment and verification

Run `npm run migrate` before deploying this build. Migration `004_model_usage` enforces a shared allowance of 100 AI operations per account per UTC day. Migration `003_delight` adds the digest cache and deletion trigger. The migration runner now keeps trigger bodies together. Fresh-install, repeat-application, and cascade behavior were checked against SQLite. Migration 003 was applied to the configured production database during the authorized deployment.

`OPENAI_TTS_MODEL` is optional and defaults to `gpt-4o-mini-tts` with the coral voice. Existing OpenAI credentials are reused. Transcript search, digests, reminders, and speech consume OpenAI usage. Stored public data is read dynamically; the public route is excluded from indexing.

Verification commands: `npm run check`, `npm test`, `npm run build`, `npm run test:smoke`. Tests cover ownership, citation validation, long-library batching, calendar escaping, byte ranges, playback failures, deletion cleanup retries, and wildcard escaping.

Deployment 183 is live. Migration 003, its digest table and deletion trigger were verified remotely. The deployed build ID matches the packaged build. Signed-out route checks passed. The launch scanner still reports pre-existing public Privacy/Terms/About/Contact gaps and its previously documented password-toggle false negative; no real-browser or microphone acceptance is claimed.
