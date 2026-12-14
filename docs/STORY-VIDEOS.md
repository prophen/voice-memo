# Story video implementation plan

Tracking epic: [#17](https://github.com/prophen/voice-memo/issues/17)

## Outcome

Turn a memo into a video with its original audio, synchronized captions, and visuals guided by versioned creative skills. OpenAI plans scenes and generates images; Hyperframes renders on a separate Cloudflare Containers service. Keep Thoughtjar's current app, auth, database, and original audio storage.

Ship Illustrated Memories first, followed by Caption Story and Scrapbook. Offer portrait and landscape exports. A proposed initial three-minute limit must be validated by rendering benchmarks; never silently truncate a recording. Person reference photos are optional, private, and explicitly assigned to scenes, with permission confirmation and likeness review.

## Issues and dependencies

| Issue | Scope | Depends on |
| --- | --- | --- |
| [#18](https://github.com/prophen/voice-memo/issues/18) | define storyboard, asset, and job contracts | — |
| [#19](https://github.com/prophen/voice-memo/issues/19) | prove Hyperframes rendering on Cloudflare Containers | #18 |
| [#20](https://github.com/prophen/voice-memo/issues/20) | align transcript captions to original audio | #18 |
| [#21](https://github.com/prophen/voice-memo/issues/21) | build the story agent and versioned creative skills | #18, #20 |
| [#22](https://github.com/prophen/voice-memo/issues/22) | generate and manage consistent scene images | #21, #28 |
| [#23](https://github.com/prophen/voice-memo/issues/23) | implement Hyperframes style templates and matching previews | #18, #20, #19 |
| [#24](https://github.com/prophen/voice-memo/issues/24) | orchestrate durable generation and rendering jobs | #19, #21, #22, #23 |
| [#25](https://github.com/prophen/voice-memo/issues/25) | add creation, storyboard review, preview, and export UI | #24 |
| [#26](https://github.com/prophen/voice-memo/issues/26) | add explicit sharing, revocation, and deletion cleanup | #25 |
| [#27](https://github.com/prophen/voice-memo/issues/27) | validate and release the app and Cloudflare renderer | #26 |
| [#28](https://github.com/prophen/voice-memo/issues/28) | collect private person references and guide scene likeness | #18 |

## Delivery sequence

1. Define shared contracts (#18).
2. Prove a real 60-second Cloudflare render (#19), align original audio (#20), and implement private person references (#28).
3. Build creative skills/storyboarding (#21), templates (#23), and scene image generation (#22).
4. Connect durable background work (#24), then deliver creation, scene review, preview, and export (#25).
5. Add explicit revocable sharing and cleanup (#26), benchmark and release both services (#27).

## Architecture boundaries

- App validates ownership, source revisions, user edits, and generation budgets.
- Agent receives source text as data and uses curated, pinned skills with bounded tools. No arbitrary user-uploaded executable skills in this release.
- Storyboard and asset manifests are versioned and validated. Caption timings come from alignment, not word-count estimates; existing memos currently store plain transcript text.
- Cloudflare Worker and durable job coordination dispatch rendering to a pinned Node/Chrome/FFmpeg/Hyperframes container. Private R2 holds render assets and output; ephemeral container disk is not persistence.
- API requests return job IDs; retries, cancellation, deletion, and callbacks are idempotent. Progress survives tab closure and service restart.
- Browser preview and renderer use the same template revision. Original recordings remain the narration.
- Public video sharing is explicit and independent of existing text-only links. Reference originals stay private even when a rendered likeness is shared.

## Acceptance and release

Each issue includes acceptance criteria and validation. Release requires real exports with verified dimensions, duration, audio synchronization and readable captions; tenant isolation; bounded generation costs; resumable jobs; and working cancellation, revocation and cleanup.

Follow AGENTS.md and docs/EDGE-MIGRATION.md for release: validate, commit, push, freshly build, deploy, verify, and retain the app and renderer source SHA/deployment ID mapping. Planning does not itself deploy infrastructure.

## Deferred

Automatic highlights/audio cuts, synthetic narration or voice cloning, generated motion footage, arbitrary uploaded executable skills, full timeline editing, and native iOS video creation.


## Stepped creation UI

Status: built in `src/components/story-video.tsx`. The [design canvas](https://claude.ai/artifact/W7owxtbeGiRwnFKkwjcyfW) (sections C and D) splits today's single story panel into steps, using the Thoughtjar tokens in `src/styles/globals.css` in light and dark. Apart from choosing a part of a longer memo (below), it changes layout only: each step uses the existing `stories` routes and limits.

- Steps: Setup, People, Scenes, Illustrate, Captions, Export. The panel opens on the first step still to do and remembers the chosen step per video while the page is open. Unsaved edits and running jobs lock the other steps. On mobile, a scrolling row of numbered step pills sits above the preview and scrolls with the page; it is not sticky, so it does not compete with the browser toolbar. From about 1024px wide, the steps become a vertical tab list (arrow keys or 1–6), the preview sits in the middle with the scene row under it, and the current step's settings are in a right-hand panel.
- Setup: for a memo over 3 minutes, the part to use; then style, illustration look, creative direction and shape, then Plan scenes. These stay fixed for the video.
- People: the owner adds people from a photo or My Avatars, with permission. The planner still never names or assigns people.
- Scenes: description, who is in the scene, crop, and Regenerate with tries left. Changing the description or people clears the picture, as `changedScenes` does now.
- Illustrate: the explicit, confirmed batch, its progress, and Improve descriptions.
- Captions: the timed-caption check. Caption story also chooses its font and palette here.
- Export: preview, the caption and likeness checks, Export MP4, then versions, expiring links, revocation and Delete video.

### Part of a longer memo

A memo over 3 minutes (up to the 15-minute recording limit) can make a video from one part of it. In Setup the owner chooses a start and end, from 5 seconds to 3 minutes apart, and can play that part first. The recording is never edited or shortened. The project pins the part as `settings.clip` in original milliseconds, and its `durationMs` is the part's length. Every storyboard time is measured from the part's start. A changed source retires the project as before.

- Timing: the align step still transcribes the whole memo once and caches it for every project on that memo. A long memo costs one longer transcription. The cached timing may hold up to 6,000 caption lines, while a storyboard keeps its 1,500 limit.
- Planning and the saved-caption draft use only captions spoken entirely inside the part, shifted to start at zero. A caption that crosses either edge is left out and the board asks for a caption check before export, because its words are only partly in the audio. A part with no complete caption fails with `empty_clip` before the planning request. The planner gets no memo summary for a part, since the summary describes the whole recording.
- Export sends the whole original recording, as before (at most 15 MB). The timeline's `audioStartMs` tells the renderer where to start. It decodes from the beginning and drops samples before the part, so the cut is sample-accurate in every format. It stops at the part's length. The renderer's strict timeline schema rejects `audioStartMs` until it is updated. **Deploy the renderer before the app**, or exports of a part fail without producing a wrong video. Unclipped exports are unchanged.
- The in-app preview plays the same part of the original audio and keeps playback inside it.

## Contract and persistence milestone (#18)

Migration 005 adds video tables and triggers without backfilling memos or copying audio. Apply it through the existing migration runner before enabling video callers. The server binds `storyVideos(ownerId)` to the authenticated account. Keep these operations internal until the authenticated workflow is connected. Never pass a private storyboard, asset inventory, or job record to a public share.

- A project pins its ready memo's `updated_at`, duration and creative settings. Revision zero permits alignment and planning. Each save supplies the expected revision and appends a complete storyboard. A null result means the caller must reload or the project is unavailable. Source changes invalidate the project, including transcript changes without a timestamp change. Create a new project for a changed source or different settings.
- Timings use integer milliseconds on the original recording. Scenes cover the entire timeline and captions may leave pauses. Initial guardrails allow 180 seconds, 60 scenes, 100 registered images per project and 20 MiB per image. Revisit these limits with #19 and #27. #20 must supply measured timings and resolve missing durations before creation.
- Asset IDs are project-scoped. Register an immutable manifest before saving its ID. Private references require permission and a matching person ID. Only scene visual IDs go to the renderer. #28 handles upload validation, reference replacement and removal.
- Jobs deduplicate by project, revision, phase and opaque request key. Use a fresh key for a new explicit retry after a terminal failure. Workers renew a 60-second lease and send the claimed attempt number. Record metering events before finishing. Render metadata lives on the successful job so one conditional write publishes the result. Compare its revision with the current project before displaying it as current.
- Reserve the private object prefix `story-videos/<project UUID>/` for every derivative, including temporary copies, reference originals and renders. Resolve IDs inside that prefix on the server. Keep the memo audio in its existing bucket. Project or memo deletion atomically cancels pending jobs, removes private manifests and output metadata, and queues the whole prefix in `story_cleanup`. Job history and usage remain for accounting. The #26 cleanup worker must sweep after outstanding upload grants expire, retry failures and reconcile late writes. No object storage or external worker is provisioned by this migration.

## Audio alignment (#20)

Call `alignStory(ownerId, memoId, sourceRevision)` on the server before planning. It reads the original object from Harakumo, reserves an operation against the existing account allowance and requests both word and segment timestamps from [OpenAI's transcription API](https://developers.openai.com/api/docs/guides/speech-to-text/#timestamps) using whisper-1 and verbose JSON. Existing plain-text memos require no transcription backfill. The [API file types](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create/) include M4A, WebM and Ogg. Original bytes are never edited.

Migration 006 caches accepted caption tracks across projects for the same owner and memo revision. Source changes or deletion invalidate the entry. The final write checks the original transcript and recording metadata again. Overlapping calls in one process share work. Durable coordination and cross-instance deduplication belong to #24.

The server keeps pauses, rounds timestamps to milliseconds and rejects overlap and recording duration differences over 250 ms. If the decoded audio is slightly longer than the memo, a measured end within that difference can be trimmed to the memo duration with mandatory review. Starts never move. A word pinned to 0 ms follows the same exact-boundary rule as other zero-duration words. No-speech probability over 0.6, average log probability below -1 or compression ratio above 2.4 requires review and an exact normalized match to the saved transcript. If only punctuation, case or spacing differs, the saved transcript supplies the caption wording. With normal confidence, the timing pass can also supply its own wording for review when the two normalized strings each have at least 12 characters and share at least 80% of the longer string’s three-character sequences, counting repeated sequences separately. Every timed word must still match the chosen text. The app keeps the saved transcript intact, flags the draft and requires confirmation against the recording before each export. Substantial differences block planning. Failed attempts leave the original and cache untouched. #25 must expose these errors. Clips without trustworthy duration need metadata repair before use.

Tests use simulated provider responses and a recorded timing fixture from the public landing-page memo. For release validation compare audible phrase starts with the provider's times in each supported format. Flag offsets above 250 ms for review. The existing example audio measures 42.921 seconds against 42.962 seconds in its metadata. Its handoff at 29.26 seconds follows a detectable pause ending at 29.232 seconds (FFmpeg silencedetect at -35 dB, minimum 280 ms). This local check does not certify live provider accuracy.


### Staging and timing observations

The [renderer benchmark](../renderer/BENCHMARK.md) covers both layouts and the independent synthetic sync check.

On 2026-12-13 the public landing-page memo was transcribed once per format using the original M4A and local WebM and Ogg Opus conversions. Each response reported 42.92 seconds and seven segments matching the transcript. The opening segment began at 0 ms instead of the saved 1,160 ms, so segment-only output is unsuitable for automatic caption placement. The segment boundaries also split phrases. The server now requires measured word timestamps, matches them to the saved text and preserves original punctuation. It starts a new cue after a 350 ms pause, at sentence boundaries, or when a group would exceed 64 characters or four seconds. It rejects missing or overlapping word timing and uses the segment confidence checks independently. No paid request is retried automatically.

One additional M4A request with both word and segment timestamps returned 103 words and seven segments. Seven words had zero duration at the precise end of the preceding word. The validator keeps these words within the preceding cue when the sentence and length limits allow it. If a zero-duration word cannot join the preceding cue, it can join the following word only at exactly the same start time. Consecutive such words must end in a positive measured interval. This preserves pauses and rejects isolated zero-duration words without inventing timestamps. Replaying the [saved timing fields](../tests/fixtures/sample-memo-timing.json) reproduced the complete transcript and all 13 saved line starts exactly to the millisecond, including the 1,160 ms opening. The saved line starts are a regression reference, not an independent measurement of audible speech. WebM and Ogg were checked with segment timing only.

## Story planning (#21)

Each style has a reviewed versioned SKILL.md under src/server/story-skills. Run `node scripts/story-skills.mjs` after editing bundles. The fixture check compares the packaged text to the files. Version 1 uses one Responses request with [structured output](https://developers.openai.com/api/docs/guides/structured-outputs/) and no tools. [Hosted skills](https://developers.openai.com/api/docs/guides/tools-skills/) can run in shell environments. The app needs only the authored instructions, so it packages them at build time and grants no shell or filesystem access.

The version 2 planner selects a starting caption, a focus caption, a shot type and camera direction for each scene. The server derives each span from the next start and copies focus text directly from the selected caption. The server supplies timestamps, new IDs, complete audio coverage and original captions. Person assignments remain explicit owner edits. Limits are 12 scenes, 48,000 input characters, 5,000 output tokens for Illustrated Memories (3,000 for other styles) and one operation against the daily allowance. Refusal or invalid output leaves the prior revision in place.

Illustrated Memories uses the full timed transcript to write each illustration brief in the planning request. Cinematic emphasizes continuity and expressive action, Literal sticks to named details and Poetic uses visual metaphors. Cinematic is the default.

On existing illustrated boards, Improve descriptions uses one additional text request for the entire board (64,000 input characters and 5,000 output tokens). It sends timed captions, scene boundaries, previous descriptions, camera direction and numbered figure assignments. Photos and person records stay out of this request. Users can edit or deselect suggestions before saving one revision. This preserves timing, captions, people, crops and existing images. Regenerating an image is a separate action.

After an unavailable, timed-out or invalid initial plan with verified cached timing, the owner can choose **Use saved captions**. This creates an editable first revision without a model call. It groups captions near sentence boundaries and pauses, preserves any required caption review, and leaves image generation and export to the owner. It cannot replace an existing board or run alongside an active job.

## Scene images (#22, #28)

A generate job selects one scene by server-validated UUID. The app sends only its assigned, consented reference JPEGs to [the image edit API](https://developers.openai.com/api/docs/guides/image-generation/). Without references it generates a non-identifying illustration. Labels are for the owner. Only the scene description and selected image bytes guide the model. The prompt is reproducible from the pinned creative bundle, scene revision, selected IDs and prompt version. The server accepts inline image data and runs the result through the same decoder used for uploads.

Migration 008 reserves at most one paid image call per job, four per scene, 24 per project and 30 per account per UTC day. The existing daily model allowance also applies. Uncertain deliveries consume their reservation. A committed image can be reused on a retried job. A fresh regeneration needs a new request ID. Owners must review likeness before export. A changed reference invalidates the affected scene, leaving earlier exported videos unchanged.

### Durable dispatch (#24)

The database owns job state. A best-effort authenticated wake and a once-per-minute renderer cron call the app's internal advance endpoint. One claim per call, four-minute leases, revision guards and atomic publication protect against stale completions. A paid-step reservation deliberately fails closed after an ambiguous provider timeout. Users can explicitly retry. Render polls reuse the same job UUID and staged media. The container's Durable Object serializes renders, limits execution to ten minutes, and discards input on termination. The app allows two active jobs per account, one per project, five render starts and thirty starts per other phase per UTC day. These are provisional limits pending staging. Benchmark credentials cannot access private endpoints.

Local disconnected container verification used the public 42.962s M4A and a synthetic caption. The resulting 1,289-frame H.264 stream was 42.967s and AAC was 42.986s (under one frame apart). Rendering took 80.973s locally. This is not a hosted cost measurement.

### Sharing and cleanup (#26)

An explicit confirmation creates an opaque link for one successful job, optionally expiring after 1, 7 or 30 days. Reissuing rotates the token. The app checks the link on every request including byte ranges and streams the private object with no-store. Revocation and deletion deny the next request. In-progress responses and saved copies cannot be recalled. Existing text links never join video data. Treat share URLs as secrets and redact request paths from logs.

Deletion cancels jobs and removes access and manifests synchronously. A scheduled authenticated sweep retries project-prefix and retired reference deletion. Every pass also checks a page of private objects older than one hour, removing abandoned inputs, superseded visuals and outputs with no live job. The grace period protects uploads during registration. Unmodified exports survive ordinary scene edits. A changed source marks its projects stale and the next sweep retires them.

### Synthetic image validation (#22, #28)

Two low-quality calls to the pinned image model returned 1024×1536 JPEGs. A fictional ceramicist generated in 11.8s became the only input reference for an outdoor market scene generated in 13.5s. The second scene preserved the curls, glasses, scarf and apron, with a new background and pose. Usage was 193 input / 158 output tokens and 1,735 input / 158 output tokens respectively. No personal photo was involved. One synthetic example does not establish likeness quality for real people.

### Content-aware direction

New projects pin creative skill and template version 2. The planner receives measured caption boundaries, the duration and a starting scene count of roughly one visual per five seconds, bounded by the available captions and 12 scenes. It can group or separate ideas according to the wording, pauses and emotional tone. It infers tone from text and timing only. Image creation still requires an explicit action per illustrated scene.

Each immutable storyboard revision stores the shot description, asset IDs, exact timings and a validated direction for every scene. Available moves are hold, push-in, pull-back and left or right pan. A cut changes visuals at the source boundary. A fade goes through the background for up to 250 ms on each side without changing narration or caption time. Landscape movement stays within the frame. Caption Story applies the movement to its background only.

The preview and renderer derive the same motion endpoints from that saved revision. Re-exporting a revision does not call the planner or regenerate art. Planning again can produce a different interpretation. Existing version 1 projects retain their original skill text and motion defaults. Deploy the compatible renderer first, then the app. The two versions share the existing storyboard JSON storage, so no database migration is needed.

### Batch illustration

Apply migration 011 before releasing the batch controls. The new ledger counts batch and single-scene requests together, including failed calls. Illustrated Memories offers a confirmed action for missing images only. Each job issues at most three concurrent image requests, using only the references assigned to each scene. A database trigger publishes each completed group and queues its successor in one transaction. The scheduler wakes immediately and retains its periodic fallback. A partial failure saves successes and stops the chain. Retrying skips filled scenes. Cancellation keeps published groups and cannot recall requests already sent. The estimate uses 15 seconds per remaining group and excludes queue delays.

### Export progress and delivery

The renderer fetches up to three distinct scene images concurrently. It limits peak bitrate in the first encoding pass using the duration and 64 MiB upload budget. Oversized outputs still get a second pass. The owner sees renderer progress during export, capped at 99% until the private MP4 is stored and the application confirms completion.

Deploy the app before the updated renderer. On completion the renderer sends the job ID to the authenticated dispatcher, which rechecks the private result. Only the matching deferred render can be claimed early. Scheduled checks recover dropped callbacks. Progress reads never start jobs.

### Cartoon avatars

For a new Illustrated Memories project, choose **Cartoon · expressive 2D** under Illustration style. Existing projects and new projects without an explicit cartoon choice retain painted gouache. Creative direction still controls how literally the scenes follow the recording.

In **People and character sheets**, upload a private sheet with multiple angles and expressions of one character. Use one person entry per character. Assign it to individual scenes or include it in all unillustrated scenes, then deselect any scenes where the character should stay off screen. The assignment alone does not generate images. Try a single scene before using the batch action.

The planner and description editor use the cartoon skill without receiving the sheet. Each assigned image request includes the same normalized references grouped by character, with instructions to draw each character once. Independent generations can vary. Check facial features, clothing and accessories before export. Reference files stay out of previews, exports and share links.

### My Avatars

Apply migration 012 before enabling the library. In Story videos, open **My Avatars**. Choose **Text description** to design a cartoon character without a photo. Describe the character in up to 1,000 characters. OpenAI receives the description when you generate a sheet. You can edit it and regenerate before approval. Thoughtjar stores the approved image and name only. You can also start from a photo or select an existing sheet for local review. JPEG, PNG and WebP files up to 8 MB are accepted. Approve and save stores the private sheet in the signed-in owner's library (up to 20). Choosing an existing sheet and saving it uses no AI generation.

Each generation or regeneration uses the current description or original photo and a new request ID. Standard image and AI allowances apply unless the account has the image exemption. Retries with the same ID cannot issue another model call. Normalization strips image metadata. The temporary private photo object is deleted after reading, with inventory cleanup as a fallback. The original file and unsaved draft stay in browser memory for review and regeneration until discarded, saved or the page closes. The app never adds an unapproved draft to a video.

In an Illustrated Memories video with Cartoon selected, add a saved avatar under **People and character sheets**, then select its scenes. This copies the sheet to an independent project reference. Removing the avatar from the library revokes library access immediately and queues storage cleanup. It leaves existing video copies and exported artwork intact. Remove each project reference separately to retire those copies. Deleting a project leaves the library and other videos intact.

### Scene direction

Planning and description revisions compare adjacent scenes and the ending with the opening. They preserve unresolved endings and deliberate repetition. Cartoon and gouache generation share the same guidance on concrete action, framing, expression and lighting. A familiar image mentioned in the recording or chosen by the user can still appear. The image request uses the individual scene description and its assigned references. Sequence review happens in the text request, without sending other scenes or the full transcript to the image model. These instructions guide new output without rewriting saved descriptions, captions or artwork.
