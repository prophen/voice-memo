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

## Mobile creation UI

Chosen direction (2026-12-14): a mode dial (design C in the [design canvas](https://claude.ai/artifact/W7owxtbeGiRwnFKkwjcyfW)). The preview fills most of the screen. One horizontal dial of words along the bottom switches the step (Memo, Style, People, Scenes, Captions, Export), and one carousel above it holds that step's choices. Use the Thoughtjar tokens in `src/styles/globals.css`, in light and dark.

- Memo: show a one-time hint to swipe the dial. For a memo over the limit, the person picks the part to use; the memo itself is not changed.
- People comes before Scenes, because scenes are drawn from who is in them. It lists the people found in the memo, with the scenes each is in and whether they have a reference photo (optional, with permission). The person can add someone who was missed.
- Scenes: each scene shows who is in it, and the person can add or remove people; that list is part of what the scene is drawn from, and changing it redraws the scene. The person can also redraw a scene, but not reorder or trim it (timeline editing is deferred).
- Captions: edits fix the text only; timing still comes from alignment.
- Desktop (from about 1024px wide; design D on the canvas): the same steps and state in one responsive page. The steps become a vertical tab list on the left, which the arrow keys and 1–6 switch. The video is in the middle with the scene row always under it. The current step's choices are in a panel on the right.
- Export: while rendering, the dial is locked and the person can leave. The finished video is private until the person makes a revocable link. Reference photos are never shared.

## Acceptance and release

Each issue includes acceptance criteria and validation. Release requires real exports with verified dimensions, duration, audio synchronization and readable captions; tenant isolation; bounded generation costs; resumable jobs; and working cancellation, revocation and cleanup.

Follow AGENTS.md and docs/EDGE-MIGRATION.md for release: validate, commit, push, freshly build, deploy, verify, and retain the app and renderer source SHA/deployment ID mapping. Planning does not itself deploy infrastructure.

## Deferred

Automatic highlights/audio cuts, synthetic narration or voice cloning, generated motion footage, arbitrary uploaded executable skills, full timeline editing, and native iOS video creation.

