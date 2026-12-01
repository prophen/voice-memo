# Changelog

Newest first.

## Weekly jar recorder

- The recorder card now puts the jar beside the controls instead of stacking everything in the middle.
- Each memo you record this week becomes a firefly in the jar. Newer ones glow brighter, and memos that never finished processing flicker until you retry them.
- Weeks start Monday. Past weeks' jars sit on a shelf above your memos; tap one to see that week.
- Upload audio is now a quiet link, and the jar shows only the live waveform while you record.
- Deleting a memo now resets Pip's conversation and closes any voice session.

## Edge runtime

- Moved production from a sleeping Node server container to a static React UI plus a same-origin edge worker, so the app no longer has a cold-start page.
- The original Next.js server build is kept as a rollback path.
- Moved the email form into a collapsed disclosure at the bottom of the summary box, and hid reminder time hints that aren't backed by a literal quote from the transcript.
- Validation: lint, TypeScript, 57 unit tests and the packaged workerd integration suite.

See [EDGE-MIGRATION.md](EDGE-MIGRATION.md).

## Expanded memo tools

- Recordings save automatically when you stop.
- Added Ask, with typed or voice questions and exact supporting citations, plus spoken playback.
- Added the morning rewind recap, calendar reminder exports, and mood and energy labels on new notes.
- Added revocable public transcript links, and deletion of notes and individual drafts.
- Search now covers every transcript.
- Playback goes through an authenticated same-origin audio endpoint with loading timeouts.
- Migration `003_delight` adds the digest cache and a deletion trigger. Migration `004_model_usage` adds the per-account daily AI allowance.

See [DELIGHT-FEATURES.md](DELIGHT-FEATURES.md).

## Recording and playback fixes

- Silent recordings now get a specific no-speech message.
- Fixed the stopped-recorder layout, uploaded versus unsaved status, permission guidance and user-facing errors.
- WebM duration metadata is written at record time, and older files are repaired locally at playback without changing the original audio.
- Audio links load separately from memo details, and memo details are prefetched.

## Accounts and email

- Replaced the shared passcode with email/password accounts, including email verification, password reset and sign-out everywhere.
- Memos are scoped to their owner. Migration `002_accounts` adds `owner_id`.
- **Upgrading from the passcode release:** existing memos keep a null `owner_id` and become inaccessible. Once the owner has a verified account, an administrator assigns them manually with `UPDATE memos SET owner_id = ? WHERE owner_id IS NULL`. Never assign them automatically to the first account that registers.
- Added emailing a memo's transcript (and optionally its summary) to one recipient. Mail is plain text with no audio attached. Sends are deduplicated by request ID and limited to ten per account per hour.

## Initial release (passcode)

- Single-user passcode gate with an HMAC-signed session cookie.
- Recorder with waveform and preview, and signed direct-to-storage uploads.
- Transcript, title, summary, tags and an exact pull-quote.
- Saved to-do, X and blog-outline drafts.
- Shipped as a precompiled Next.js package so the small hosting container doesn't have to compile on startup.
