# System design

## Data

`memos`: id, owner_id, created_at, updated_at, status, error, audio_key, audio_content_type, audio_bytes, duration_ms, transcript, title, summary, tags_json, pull_quote. Mood, energy and share_token are active. embedding_json remains reserved.

`memo_actions`: id, memo_id, kind, content, created_at. Kinds are todo, x_post and blog_outline.

`memo_emails`: id, owner_id, memo_id, created_at, status. Reservations prevent duplicate sending and enforce ten attempts per account per hour.

`cancelled_user_uploads`: id, owner_id, audio_key. Prevents reuse of discarded upload IDs. `cancelled_uploads` is a retained legacy table.

`ask_turns`: id, created_at, question, answer, source_memo_ids_json, tts_audio_key. Reserved schema only; current Ask requests return grounded answers without persisting turns.

The migration runner maintains its schema ledger. SQL migrations and the owner-column migration are retry-safe. Legacy ownerless memos stay inaccessible until explicitly assigned by an administrator.

## Recording and processing

1. The user grants microphone permission. The app shows permission guidance while waiting and a live level meter during capture.
2. Recordings stop at 15 minutes or near 15 MiB. WebM duration metadata is repaired before preview/upload. Very low measured input produces an advisory, not a rejection.
3. Stopping a normal recording automatically saves; very quiet recordings retain the preview step. Save reserves a stable memo ID and signs an upload with exact byte count and content type. Network failures retain the in-memory recording and offer retry or download.
4. Once PUT succeeds, the UI says uploaded/saved even if processing fails. The processing request claims the row atomically. The server checks Storage byte count, transcribes speech, saves the transcript, then generates metadata. Retries reuse saved transcripts.
5. Empty transcription produces a specific no-speech message. Other errors are safe user-facing messages; logs contain bounded operation, memo ID, category and status, without audio or transcript contents.
6. Detail metadata loads independently of playback links. Playback uses an authenticated same-origin endpoint with fresh server-side storage signing, byte ranges, and bounded loading errors. Processing detail pages poll only while active; no keep-alive pings.

## Access and limits

Verified accounts see only their own memos, audio links, drafts and transcript email operations. Cookies are httpOnly, SameSite=Lax and Secure in production. Every protected entry verifies the remote token; revocation is not cached. SQL is parameterized. OpenAI and Harakumo keys remain server-side. Audio stays in private remote storage, not container disk. A ten-minute processing lease allows interrupted requests to be reclaimed. The current deployment is a single container; durable jobs would be a separate future change.

## Digest and deletion

`daily_digests` stores owner_id, day_key, fingerprint and content. The browser requests yesterday in its local timezone on opening the library and on date rollover. Text is reused only for an unchanged library; speech is generated on demand. Migration 003 adds this table and a before-delete trigger that removes memo drafts, email records and owner digest cache entries, and writes an upload cancellation marker. Storage cleanup is retried from that marker if deletion fails.

Share tokens are random UUIDs. Public pages select only title, summary, transcript and quote from ready memos. Revocation clears the token. Calendar exports escape and fold UTF-8 iCalendar lines and require the user to choose a local date/time.

## Live edge build

The candidate uses the same schema and cookies with a static SPA and one worker. Question recordings now use signed Storage PUTs and owner-bound expiring tickets. Audio is streamed rather than buffered for playback. Digest dates use Pacific local midnights and on-demand cache checks without an interval. The user authorized the cutover; production is now the edge worker. The former Next build is preserved for rollback.
