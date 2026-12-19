# Thoughtjar iPhone feature parity plan

Feature sequence (not a release checklist): memo foundations → typed Ask Pip → speech and rewind → live Pip → memo tools → capture and library → accounts and onboarding → release verification.

Snapshot: December 19, 2026 · [main at df030fa](https://github.com/prophen/voice-memo/tree/df030fa2c762f3e205529e5722cffba1d550221b/ios). **In source** means present in that tree, not deployed, device-accepted or distributed. The phase checklists below describe the original acceptance criteria, not a queue of new implementations. Keep the native jar/firefly design, durable recording and existing [mobile bearer API](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/src/server/http/mobile.ts) with shared authorization, limits and retry semantics.

## Development can continue

**Next independent milestone: Live Pip media and session integration (phase 4).** Build on the existing WebRTC transport and bearer session adapter. Connect the app’s call lifecycle to media, preserving exclusive microphone ownership and teardown on session changes. Use local peers and mock session responses for regression coverage. Actual iPhone audio routing and calls against an authorized live service require separate verification.

**In parallel: Debug upload diagnostics.** Investigate why the pause did not appear. Show when armed, the sync stage and URLSession-reported bytes sent versus total. Make the paused state and **Resume upload** prominent on the recorder. Retain the last progress and explain failures before the pause. Keep these controls and diagnostics out of Release. Preserve saved audio and existing retry guarantees.

Neither workstream depends on another manual upload test. Keep automated checks with each change and record local, Simulator, device and live results separately.

## Merged recovery and session work

| Work | Existing offline evidence | Still outside that evidence |
| --- | --- | --- |
| [#89](https://github.com/prophen/voice-memo/pull/89) · discard after process exit (tests and instructions) | Mac at `e484b5e`: discard recovered across two processes with explicit retry. Offline Simulator at `be8a7ea`: pending discard and audio survived cold launch. The app retried automatically and cleaned up after mock connectivity returned, without reupload or resurrection. | Physical relaunch, real storage reconciliation and interruption during a real upload |
| [#93](https://github.com/prophen/voice-memo/pull/93) · pull-to-refresh cancellation | At `877b164`, Simulator cancellation test and mock pulls passed: updated title on success, retained row and retry warning on 503. | Real network and device gestures |
| [#94](https://github.com/prophen/voice-memo/pull/94) · session change stops playback | At `ded97a5`, one Simulator XCTest covered pending playback. Playing and paused states used mock output on Linux. | Audible playback and real session event delivery |

## Merged features and evidence limits

| Capability | Implementation on main | What was checked |
| --- | --- | --- |
| Recorder jar [#86](https://github.com/prophen/voice-memo/pull/86) | Existing microphone levels drive the bars; Stop restores weekly or empty artwork. | Synthetic levels and standalone Simulator artwork at `80d854c`, not the app’s Stop transition, real input, VoiceOver or system Reduce Motion. |
| Original audio [#87](https://github.com/prophen/voice-memo/pull/87) | Save a synced original to Files from detail; share local copies separately. | In-app Debug Simulator export at `9471c17` preserved all 3,077 synthetic WebM bytes. No live download or device check. |
| Sign-in [#88](https://github.com/prophen/voice-memo/pull/88) | Show/hide password and remask when inactive. | Offline Simulator at `9ac9d6b`: continuous typing, Hide and Home remasking with synthetic input, not real authentication. |
| Password recovery | [#80](https://github.com/prophen/voice-memo/pull/80) (API) and [#81](https://github.com/prophen/voice-memo/pull/81) (native). The native reset screens require the updated service and return to separate verified sign-in. | Fake auth at [19df48d](https://github.com/prophen/voice-memo/commit/19df48d30445c7edba03e56576a5ead70d560ec4); Mac checks at [754d5b2](https://github.com/prophen/voice-memo/commit/754d5b23e1453b5e41dbf5ddf9ad39f6f2f49a1c) on the client branch, not proof of email delivery or a live reset. |
| Generate to-do, X and outline drafts | [#83](https://github.com/prophen/voice-memo/pull/83) (API) and [#84](https://github.com/prophen/voice-memo/pull/84) (native). Saved drafts already support selection/copy ([#58](https://github.com/prophen/voice-memo/pull/58)) and deletion ([#59](https://github.com/prophen/voice-memo/pull/59) and [#60](https://github.com/prophen/voice-memo/pull/60)). | [Synthetic adapter checks](https://github.com/prophen/voice-memo/blob/a84cee4d1025bb9b307aced6763945245dc09847/ios/README.md#L246-L248) and the client’s `--drafts` fixture at [0fbc6c9](https://github.com/prophen/voice-memo/commit/0fbc6c9cfeef970399f272f705f1c2d2a88cd4f0) do not verify generation against a deployed Worker and authorized provider. |

## Feature inventory

| Capability | In source on main | Remaining work |
| --- | --- | --- |
| Appearance | Persisted System/Light/Dark | Check sheets, navigation and Dynamic Type on device |
| [#13](https://github.com/prophen/voice-memo/issues/13) · open | Metadata, quote navigation, local/authenticated playback, seek, processing, retry and discard | See phase 1 for confirmed device paths and gaps |
| [#14](https://github.com/prophen/voice-memo/issues/14) · closed | Typed library-wide Ask Pip, citations, follow-ups and reset ([#36](https://github.com/prophen/voice-memo/pull/36)) | [Matching Worker and device checks](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L136-L147), including account isolation |
| [#15](https://github.com/prophen/voice-memo/issues/15) · closed | Marin/Cedar previews, spoken answers and cited Morning Rewind ([#45](https://github.com/prophen/voice-memo/pull/45)) | [Speech/digest service and physical audio checks](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L480-L497) |
| [#16](https://github.com/prophen/voice-memo/issues/16) · open | Bearer exchange ([#47](https://github.com/prophen/voice-memo/pull/47)), local WebRTC, captions, controls, cited follow-ups and minimized browsing ([#53](https://github.com/prophen/voice-memo/pull/53), [#57](https://github.com/prophen/voice-memo/pull/57)) | [Debug peers use synthetic events and disabled tracks](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L504-L521). Wire the normal app to real media and sessions; verify interruptions, mute, teardown and grounding on hardware with authorized service access. |
| Memo tools | Editable .ics reminder [#62](https://github.com/prophen/voice-memo/pull/62), public preview/share/revoke [#63](https://github.com/prophen/voice-memo/pull/63), transcript email [#64](https://github.com/prophen/voice-memo/pull/64), permanent deletion and reupload protection [#65](https://github.com/prophen/voice-memo/pull/65) | Verify calendar handoff, revoked URLs, single delivery and deletion across sync/relaunch |
| Capture | Durable auto-save, review/export, [Files import and codec limits](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L88-L94) [#66](https://github.com/prophen/voice-memo/pull/66), level/quiet/final-minute feedback [#70](https://github.com/prophen/voice-memo/pull/70), local discard [#71](https://github.com/prophen/voice-memo/pull/71) and sync status [#72](https://github.com/prophen/voice-memo/pull/72) | Check physical audio, import limits, offline recovery and interrupted upload; verify jar reset on Stop |
| Library | Search, pagination, day groups and week filters [#67](https://github.com/prophen/voice-memo/pull/67)/[#68](https://github.com/prophen/voice-memo/pull/68); timeline and stable fireflies [#73](https://github.com/prophen/voice-memo/pull/73)/[#74](https://github.com/prophen/voice-memo/pull/74) | Verify live pagination, DST and week selection on device |
| Onboarding | Bundled sample [#75](https://github.com/prophen/voice-memo/pull/75), recording/upload guidance and privacy links [#76](https://github.com/prophen/voice-memo/pull/76); signup service [#77](https://github.com/prophen/voice-memo/pull/77) and forms with password visibility [#78](https://github.com/prophen/voice-memo/pull/78) | Check first use and accessibility; real verification, resend and sign-in need a matching service and email |
| Sign-in, sign-out everywhere, account email | Implemented | Preserve |
| Public share page, marketing site, browser installation and WebMCP integration | Website capabilities | Keep web destinations working; provide native onboarding/share entry points. Browser WebMCP has no direct SwiftUI equivalent; any App Intents integration is a separate follow-up, not an invented parity requirement |

## Offline Simulator evidence on bb1a3eb

- **Memo polling:** on iPhone 17 Simulator, a mock 403 on the next detail request after 4.06 seconds replaced a processing memo with an empty sign-in form without another tap. No further detail requests occurred during 10.466 seconds of inactivity. This passed for the client only; no live revocation, second account or 401 in this replay.
- **Files import:** one synthetic WAV chosen through Files survived source removal and app relaunch offline. All 32,044 bytes were unchanged. This does not cover other formats, upload or physical playback.
- **Filtered library:** one tap on **Load more** appended match 51 while retaining match 01. Mock pages returned 50 then 1; this was not a count of all rows in the UI or a live query.

## Earlier offline QA checkpoints

Use the revision named in each PR, not the latest branch tip. These checks do not establish production readiness.

- Memo tools: [#64](https://github.com/prophen/voice-memo/pull/64) at [fb9a12a](https://github.com/prophen/voice-memo/commit/fb9a12ab0b78fdcfb2024e44404b3d78d6fe8c08) combines reminder, sharing and email. [#68](https://github.com/prophen/voice-memo/pull/68) at [288a2ab](https://github.com/prophen/voice-memo/commit/288a2ab7cbabc4d610714ddd80560f84d8ba075d) covers deletion and library checks together.
- Capture and library: [#70](https://github.com/prophen/voice-memo/pull/70) at [3d939ec](https://github.com/prophen/voice-memo/commit/3d939ecfc465cad8dedd6cdea0519fb38afb8929) covers meter feedback; [#74](https://github.com/prophen/voice-memo/pull/74) at [fc93f8c](https://github.com/prophen/voice-memo/commit/fc93f8cab3a33b8c405d13524c5d7b0b51c6f7a2) covers week selection with unsent search edits. Neither checks actual microphone input or touch interaction.
- Signup and upload: [#78](https://github.com/prophen/voice-memo/pull/78) at [9c40622](https://github.com/prophen/voice-memo/blob/9c4062233366b8be475015a3f0ce4f9dedb91663/ios/README.md#signup--offline-qa) passed separate `--signup` and `--upload` suites and an unsigned generic build. [#79](https://github.com/prophen/voice-memo/pull/79) at [1ab6391](https://github.com/prophen/voice-memo/commit/1ab6391c5b79c1ace2c587222d4d22c21c14cf01) tests the Debug upload pause with simulated progress.

## Phase 1 — Complete the memo foundation

[Deployment 228 included discard](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L372-L376). The [device log](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L394-L450) confirms full-quote navigation, local and remote seek, the reported WebM/Opus repair, playback-to-recording handoff, lock/resume, local account switching, online discard and retry reconciliation, and offline discard recovery in the running app. Supported Opus subsets do not imply universal WebM/Ogg playback.

Merged follow-ups narrow the remaining checks:

- [#90](https://github.com/prophen/voice-memo/pull/90): Simulator at `39d653d` showed automatic completion, polling stop on exit and a mock 401. The later Mac host checks at `fe9a40c` did not repeat the UI replay.
- [#91](https://github.com/prophen/voice-memo/pull/91): Mac fixture at `36df467` cancelled a stalled download on recording takeover and suppressed late playback. The app was not launched.
- [#92](https://github.com/prophen/voice-memo/pull/92): Simulator at `6467854` recovered the same memo after one Retry, with one upload request and 42,117 unchanged local bytes. This did not verify pull-to-refresh.

**Device and live gates:** start and save a recording during a real stalled download, check remote cache isolation on revocation, observe independent processing completion and recover from a real transient failure without duplication. Verify offline discard after physical relaunch separately from the merged [#89](https://github.com/prophen/voice-memo/pull/89) fixture.

### Original acceptance scope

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

- Reuse the [local WebRTC experiment](https://github.com/prophen/voice-memo/blob/df030fa2c762f3e205529e5722cffba1d550221b/ios/README.md#L545-L558). Verify the dependency and build footprint for the normal app; keep provider credentials server-side.
- Use the existing mobile bearer session exchange rather than the browser route. Preserve instructions, model-operation limits and authenticated memo lookups.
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

Backend adapter phases need a separate synchronized production release using `docs/EDGE-MIGRATION.md` before a native build can use them live. Keep route contract tests for bearer authentication, ownership, browser rejection, payload limits and safe errors. Verify the deployed revision separately; deployment 228 is evidence only for its own source.

### Physical mid-upload interruption — open and unverified

**Required before TestFlight, not before independent development.** Only Nikema’s explicit confirmation can mark this check passed.

On an iPhone 12 Pro Max running Debug [f772e81](https://github.com/prophen/voice-memo/commit/f772e81928c3d354aaebdc93f63eb7ca57b723a4), Nikema enabled **Pause next upload partway through** and saved a recording online. **Paused during upload** never appeared. After connectivity was lost, the recording remained on the phone marked **Needs attention**. Sync and library refresh both reported offline errors. The byte count at disconnection is unknown, so this confirms retention, not a mid-transfer interruption or successful recovery.

For a future [physical check](README.md#interrupted-audio-transfer-check-debug-only), capture URLSession progress with `0 < bytes sent < total` before disconnecting. Verify the transfer fails offline, the recording remains intact and retry after reconnect produces exactly one complete memo with audio and transcript. Use an approved non-production setup. Simulated progress does not establish physical recovery. The separate post-upload, pre-confirmation test already passed; do not repeat it or count it toward this requirement.

### Distribution

The [icon](https://github.com/prophen/voice-memo/pull/41) and [build metadata](https://github.com/prophen/voice-memo/pull/33) are in source. Verify the signed distribution archive, unique build number and accessibility on device. Watch, widgets, App Intents, background transfer scheduling and local-copy cleanup are separate native enhancements; they do not block web feature parity.

## Source map

- Visuals/capture: `src/styles/globals.css`, `src/components/{theme-toggle,mascot,recorder}.tsx`
- Library/detail/tools: `src/components/{memo-library,memo-detail,memo-tools,audio-player}.tsx`, `src/lib/{weeks,memo,calendar}.ts`
- Pip/rewind: `src/components/pip/{pip-provider,pip-sheet}.tsx`, `src/components/memo-assistant.tsx`, `src/lib/{live,live-conversation,digest-day}.ts`
- Account/onboarding: `src/components/{login,settings,landing,privacy-policy}.tsx`
- Backend contracts: `src/server/api/routers/{memos,auth}.ts`, `src/server/http/{mobile,voice,live}.ts`, `src/server/services/assistant.ts`
- Native baseline: `ios/Thoughtjar/{ThoughtjarApp,AppModel,Recorder}.swift`, `ios/ThoughtjarCore`, `ios/README.md`
