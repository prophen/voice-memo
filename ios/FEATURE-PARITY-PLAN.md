# Thoughtjar iPhone feature parity plan

Source audit: December 9, 2026. This is an implementation plan, not a claim that the features below are shipped. Native visual design has been approved by the user. Appearance selection is implemented in this change. Backend extensions and deployment are future work; nothing in this plan deploys production.

## Product direction and order

Keep the native jar/firefly design and the verified durable recording behavior. Make Ask Pip available early rather than putting it behind every library/tool feature. Deliver in this order: **memo foundations → typed Ask Pip → spoken answers and morning rewind → live Pip → memo tools → capture/library completeness → account/onboarding → release verification**. Each phase is a separately reviewable implementation and device check.

Use existing server services and their authorization, limits, and idempotency. Extend the JSON bearer API rather than embedding the website or maintaining a second AI implementation. Existing `/api/mobile/v1/memos/:id` responses already contain richer web data; expand Swift models to consume it. Mobile routes include login/session/logout, paginated listing, detail, upload/confirmation, discard, authenticated audio and typed Ask Pip. Most other capabilities need explicit native routes before they can work in production.

## Implementation issues

The first four deliverables are tracked in GitHub. Start with #13; the remaining roadmap phases will be broken into issues as they approach implementation.

| Order | Issue | Dependencies |
| --- | --- | --- |
| 1 | [#13 — Memo details and native audio playback](https://github.com/prophen/voice-memo/issues/13) | Implemented locally; see README for codec/device/deployment gates |
| 2 | [#14 — Typed Ask Pip with citations and follow-ups](https://github.com/prophen/voice-memo/issues/14) | #13 for complete source navigation; typed API work can proceed independently of playback codec work |
| 3 | [#15 — Pip voices, spoken answers and morning rewind](https://github.com/prophen/voice-memo/issues/15) | #13, #14 |
| 4 | [#16 — Live Talk to Pip](https://github.com/prophen/voice-memo/issues/16) | #13, #14, #15; begin with a native transport spike |

Each issue includes scope, source references, acceptance criteria and validation requirements. These are planning dependencies, not claims of completed work. Keep this table and the issue checklists current as implementation lands.

## Feature inventory

| Web capability | iPhone today | Planned delivery |
| --- | --- | --- |
| Light/dark appearance | System appearance plus persisted System/Light/Dark menu in this change | Maintain across sign-in, sheets, and navigation |
| Record, 15-minute limit, save and transcription | Implemented, with durable local storage and offline recovery | Preserve; add near-limit and quiet-input feedback in phase 6 |
| Recording preview, discard, original download; import audio | Local audio export only; stop automatically saves/syncs | Phase 6: preview/playback, explicit discard, Files import; retain immediate durable save |
| Current/weekly jars, fireflies per memo, unfinished markers, audio-reactive jar | Timeline jars and week selection implemented in source | Phase 6: verify on device; audio-reactive jar remains separate |
| Library search, full pagination, daily groups, weekly filters | Implemented in source | Phase 6: requires mobile list filters and device checks |
| Title, summary, full transcript, date/duration | Implemented; #13 adds tags, mood, energy and quote navigation locally | Focused device review pending |
| Original audio playback and seek | #13 local/authenticated playback, seek and retry implemented locally | Local WebM/Opus wrapping implemented; physical retest and remaining unsupported formats pending |
| Processing updates, retry, discard unfinished memo | #13 states, foreground polling, retry and durable discard implemented locally | Discard adapter requires backend release; device verification pending |
| Ask Pip typed questions, follow-ups, cited sources, new conversation | Implemented in client and adapter | Requires backend release and device checks |
| Listen to Pip answers, Marin/Cedar choice and previews | Implemented in client and adapter | Requires backend release and device checks |
| Morning rewind with citations and spoken recap | Implemented in client and adapter | Requires backend release and device checks |
| Talk to Pip live, captions, mute/end, minimized ongoing conversation, voice visualization | Missing | Phase 4 |
| Turn into to-do list, X post, blog outline; saved draft selection/copy/delete | Partial | Phase 5: select, copy and confirm deletion of a saved draft in memo detail; generation pending |
| Suggested calendar reminder, editable title/date, .ics export | Implemented in client and adapter | Phase 5: requires backend release and device checks |
| Create/copy/open/revoke public memo link | Implemented in source | Phase 5; preview title, summary, optional quote and full transcript. Share or copy the URL via the system sheet. Requires the mobile share adapter; device verification pending. |
| Email transcript with optional summary | Implemented | Explicit Send and same-request retry; requires updated Worker |
| Permanent memo/audio/draft/public-link deletion | Implemented | Phase 5; confirmed deletion blocks reupload and keeps failed cleanup available for explicit retry |
| Sign-in, sign-out everywhere, account email | Implemented | Preserve |
| Signup, verification/resend, password reset/code, password visibility | Native signup with password visibility and verification/resend in source; requires mobile signup service | Phase 7: password reset remains on web; sign-in visibility and device checks pending |
| Voice preference, recording/upload guidance, privacy policy, sample memo introduction | Partial | Voice preference in phase 3; remaining account/onboarding content in phase 7 |
| Public share page, marketing site, browser installation and WebMCP integration | Website capabilities | Keep web destinations working; provide native onboarding/share entry points. Browser WebMCP has no direct SwiftUI equivalent; any App Intents integration is a separate follow-up, not an invented parity requirement |

## Phase 1 — Complete the memo foundation

Issue #13 implementation is now in the local source: metadata/quote navigation, shared bounded authenticated playback, foreground status/retry, and durable discard reconciliation. See `README.md` → “Issue #13 — Memo foundation” for actual validation. The discard adapter still requires backend deployment, physical playback/accessibility checks remain pending, and WebM/Ogg need a playable derivative before claiming full format parity. The bullets below retain the acceptance scope.

- Expand Swift DTOs for tags, mood/energy, pull quote, audio content type, draft metadata and share state, with compatibility for absent/nullable fields.
- Add a shared audio coordinator for local recordings and authenticated remote audio. Use supported authentication without tokens in URLs; decide between bounded private downloads and a supported streaming transport after a small playback spike. Keep caches scoped to account/server and clear active playback on sign-out.
- Exercise old WebM/Ogg recordings before claiming full playback compatibility. If native decoding cannot play an existing format, plan a server-produced playable derivative while retaining the original; do not silently exclude web-created memos.
- Add processing status, foreground refresh while processing, retry using existing confirmation semantics, and discard unfinished memo via a new adapter route. Stop refresh when leaving the screen or losing authorization.
- Show the quote and highlight its actual occurrence in the transcript. Preserve copy/select text.
- Acceptance: local and remote playback/seek, expired auth, unsupported format/failure recovery, ready/error/unfinished states, retry without duplicates, quote navigation, and safe recording-versus-playback arbitration.

## Phase 2 — Ask Pip, typed first

- Add an Ask Pip entry point on recorder/library and memo detail, opening a native conversation sheet. Follow the existing web library-wide question scope; do not silently scope questions to the open memo.
- Add a mobile adapter for `memos.ask`: question, recent conversation history and device time zone in; answer and source records out. Share the existing validation and model-usage limits. Audit route body limits for bounded history rather than inheriting the current generic 8 KB cap blindly.
- Display the answer with supporting memo titles, dates and exact quotes. A source opens its memo. Preserve typed input on error, show progress, and support New conversation.
- Match the web's six-turn context window; keep conversation state ephemeral initially. Cancel/ignore old requests after reset, sign-out, account change or deletion. Never reuse deleted memo text as evidence.
- Acceptance: a question across several memos, a follow-up, no-match answer, rate limit/network failure, stale-response cancellation, source navigation, and two-account isolation. Pip stays grounded in memos and does not claim it performed tools/actions.

## Phase 3 — Pip’s voice and morning rewind

- Expose native speech and digest adapters using existing services. `/api/voice` is currently a browser-authenticated route, not a native bearer API; factor shared service logic or add a properly authenticated adapter without weakening browser boundaries.
- Add Listen/pause/replay for answers and recaps, Marin/Cedar selection, bundled voice previews, and a persisted device preference. Show the AI-generated voice disclosure.
- Add morning rewind for the previous local calendar day, citations and explicit refresh. Calculate calendar boundaries with the device time zone, including 23/25-hour DST days; invalidate on day/time-zone/account changes.
- Acceptance: empty yesterday, cited recap, midnight/DST boundaries, speech failure/retry, both voices, and no simultaneous recorder/Pip/sample audio.

## Phase 4 — Live Talk to Pip

- First perform a small native transport spike against the existing SDP/WebRTC flow. Choose and document a maintained iOS-compatible dependency and its build footprint before integrating it. Provider credentials remain server-side.
- Add a bearer-authenticated native live-session adapter reusing existing instructions, model-operation limits, and backend memo lookups. Current browser `/api/live` cannot simply be called with the native session as-is.
- Port the conversation lifecycle: connect, listening/thinking/speaking, live captions, grounded lookup results/citations, user interruption, microphone mute, end, retry, and minimizing/reopening within the app. Voice changes apply after the call ends.
- Match lookup cancellation and replacement semantics from `src/lib/live-conversation.ts`: a corrected question invalidates the older result; lookup failure cannot produce fabricated memo facts.
- Give one coordinator ownership of microphone and playback. Never run a memo recording and live call together. Explicitly decide behavior on lock/background, phone calls, headset changes and session expiry; in-app minimization must not imply background-call support.
- Acceptance: complete conversations with follow-ups, interruptions, captions, minimize/reopen, mute/end, offline/timeout, account revocation, headset/call changes, and checks that no microphone or connection remains active after ending.

## Phase 5 — Turn thoughts into useful outputs

- Drafts: generation for all three existing kinds, stable request IDs on retry, saved-draft selection, selectable/copyable text, and confirmed deletion.
- Reminders: reuse the existing suggestion; let the user edit title and choose local date/time; share an equivalent .ics file with its ten-minute alert. Native calendar insertion can be an enhancement, not a prerequisite or an automatic write.
- Sharing: show exactly what becomes public, explicitly create/revoke, use the system share sheet, open the existing public web destination, and handle revoked links.
- Email: recipient plus optional summary, explicit Send, pending/success/failure states, and existing request-ID behavior to avoid accidental duplicate sends.
- Memo deletion: confirm scope, stop playback/Pip lookups, delete remote content and reconcile the corresponding account-scoped local copy/queue. Prevent a retained local item from resurrecting a deleted memo.
- Acceptance: every mutation's normal/error/retry states, no duplicated draft/email side effects, revoked share access, deleted draft disappearance, and deletion followed by sync/relaunch.

## Phase 6 — Full library and capture parity

- Expose list search/range and timeline through the mobile API; implement pagination without dropping earlier results, daily groups, clear filters and empty/error states.
- Group weeks from Monday midnight in local time with calendar arithmetic. Drive jars from actual memo IDs, with stable positions, age brightness and unfinished markers matching the web.
- Add supported Files import for MP3/M4A/WAV/Ogg/WebM, checking actual format, duration and the shared 15 MB/15-minute limits. Copy imported files into durable account-scoped storage before upload; resolve native codec limitations explicitly.
- Add local recording review/playback and discard without regressing stop/save, interruption recovery or offline retention. Keep automatic saving; if review-before-sync is introduced, give it an explicit durable draft state rather than holding audio only in memory.
- Add real microphone-level feedback, quiet-input guidance, the final-minute warning and clear processing progress. Preserve export and retry recovery; if exposing the web's “upload as a new memo” recovery option, make the new identity explicit and never use it as the default retry.
- Acceptance: >50 memos, search plus week filters, DST week boundaries, imports at/over limits, unsupported/corrupt files, offline review/reopen, discard safety, and existing recording/sync checks where affected.

## Phase 7 — Account and onboarding completeness

- Add narrowly validated native signup, verify/resend and reset-password adapters over existing auth services. Retain verified-user requirements, safe account-existence messaging, code expiry/rate limits and Keychain session handling.
- Native forms include password visibility and one-time-code entry, with clear confirmation and retry states. Sign-out remains “everywhere.”
- Add privacy policy access before/after sign-in, recording/upload guidance, and a clearly marked sample memo with its audio, transcript and generated outputs for first use. Keep marketing/public URLs on the website; later universal-link support can open owned memos appropriately without treating public links as authentication.
- Acceptance: new account through verification/sign-in, resend/expired/wrong codes, reset/sign-in, session revocation and account isolation. No real sample memo is silently inserted into an account.

## Delivery and release gates

For each phase: targeted Swift/core or backend tests for the changed behavior, Debug and Release builds, accessibility and light/dark/Dynamic Type review, then a focused device check. Do not repeat the full recording acceptance matrix for cosmetic-only changes. Commit each completed slice and record results in `ios/README.md`.

Backend adapter phases need a separate synchronized production release using `docs/EDGE-MIGRATION.md` before a native build can use them live. Keep route contract tests for bearer authentication, ownership, browser rejection, payload limits and safe errors. No push or deployment is part of the current appearance/plan task.

Before TestFlight, finish the still-pending physical network loss **during** upload check with a repeatable paced transfer; the completed post-upload/pre-confirmation test does not cover it. Also close the distribution icon/signing/versioning and accessibility/device-review tasks. Watch, widgets, App Intents, background transfer scheduling and local-copy cleanup are separate native enhancements; they do not block web feature parity.

## Source map

- Visuals/capture: `src/styles/globals.css`, `src/components/{theme-toggle,mascot,recorder}.tsx`
- Library/detail/tools: `src/components/{memo-library,memo-detail,memo-tools,audio-player}.tsx`, `src/lib/{weeks,memo,calendar}.ts`
- Pip/rewind: `src/components/pip/{pip-provider,pip-sheet}.tsx`, `src/components/memo-assistant.tsx`, `src/lib/{live,live-conversation,digest-day}.ts`
- Account/onboarding: `src/components/{login,settings,landing,privacy-policy}.tsx`
- Backend contracts: `src/server/api/routers/{memos,auth}.ts`, `src/server/http/{mobile,voice,live}.ts`, `src/server/services/assistant.ts`
- Native baseline: `ios/Thoughtjar/{ThoughtjarApp,AppModel,Recorder}.swift`, `ios/ThoughtjarCore`, `ios/README.md`
