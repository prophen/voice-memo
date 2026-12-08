# Thoughtjar product promo

83.3-second product overview, separate from the focused Pip conversation demo. The user selected a journey through one existing memo and approved reuse of the personal conversation. Built from the live application, the existing Pip recording, actual brand assets and instrumental catalog music.

## Coverage

| Feature | Evidence |
| --- | --- |
| Record/upload entry point | Live recorder controls; no simulated new recording |
| Replay, summary, tags, tentative mood/energy | Existing saved memo |
| Exact quote and transcript | Real highlighted quote in expanded transcript |
| Full-text search and weekly library | Live search for “job search” |
| To-do list, blog outline, X post | Generated to-do/blog output and visible X control |
| Calendar reminder | Generated reminder, date/time and ICS export controls |
| Public links and email | Actual controls and privacy copy; no link published or email sent |
| Morning rewind | Actual empty state; no invented recap |
| Pip voice conversation and citations | Original recorded follow-up about a more positive memo |

Transcript spelling edits on the current local branch are not in the live deployment, so they are not demonstrated. Account administration, deletion and password-reset flows are omitted from this product-focused overview.

## Files and reproduction

- `SPEC.md`: creative scope and factual guardrails.
- `shots.json`: captured source intervals and crop rectangles.
- `prepare.py`: prepares clips from `assets/live-capture.mp4` and the existing `../pip-case-study/assets/conversation.mp4`.
- `build.py`: writes the initial editable scene HTML. Direct scene edits are supported; rerunning this script replaces them.
- `compositions/`: independently editable scenes.
- `assets/logo.png`, `assets/pip.png`: copied from the app's brand files.
- `assets/music.wav`: HeyGen music catalog track `1df8297e2b7947bd91e6d8768acb2673`, resolved through HyperFrames; source description “warm upbeat instrumental, optimistic confident pulse, light percussion, no vocals.”

Generated footage, music files, renders and caches are kept locally and ignored by Git. Retain the assets folder when moving the project. Live capture was recorded through the T3 browser on 2026-12-08; the unmodified original is retained in local browser attachments.

```sh
python3 prepare.py
python3 build.py
npm run check
npm run dev
npm run render -- --quality delivery -o renders/thoughtjar-product-promo.mp4
```

The promo uses the real conversation at original speed, with waits shortened. Speech is normalized and the music ducks beneath it. Captions for the Pip segment come from the observed UI transcript, with phrase-level timing; review by listening before publication.
