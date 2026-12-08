# Thoughtjar: talk to your memos

A 54.4-second case-study demo edited from the owner's 88.4-second Pip conversation. The owner approved sharing the conversation. This is a standalone video project; it does not change or deploy the app.

The edit preserves the original voices, wording, order and playback speed. It removes the initial connection wait, two retrieval waits, a pause between turns, and the silent tail. An opening label discloses the shortened waits. The UI's live transcript remains visible; no generated speech, music or replacement UI was added.

## Rebuild

Requires Python 3, FFmpeg, Node.js and the pinned HyperFrames CLI (0.10.24).

```sh
python3 prepare.py '/path/to/Memo Summary and Analysis.mp4'
npm run check
npm run dev
npm run render -- --quality delivery -o renders/thoughtjar-pip-demo.mp4
```

`edit.json` records source intervals. Source media, derived footage, render output and tool caches are ignored by Git. Keep the original recording to reproduce the edit. `index.html` is editable in the HyperFrames desktop app.

Use the MP4 with player controls and sound available on the case-study page. The recording is landscape; the embedded UI transcript is best read full-screen, particularly on phones.
