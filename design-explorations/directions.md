# Voice Memos: three UI directions (concept)

These are proposals only. No app code has changed. Open `design-explorations/directions.html` to switch between directions, desktop and 360 px mobile, library and memo detail, and to run a simulated recording. Nothing in that file uses the microphone or the network, and all memo content is made up.

## What's wrong with the current look

The current P0 UI works, but it looks like a lot of AI-generated "calm" apps:

- **Palette.** Cream `#f7f6f1` with sage `#e8ebdf` and a rust accent `#a94f36`. This is the default "warm, quiet, premium" palette, so it doesn't say anything about audio.
- **Type.** A large italic Georgia headline with one word in the accent color ("A little room for your *thoughts.*"), next to Avenir Next. This editorial-serif-plus-humanist-sans pairing is a common trope.
- **Labels.** Tiny uppercase eyebrows ("A MOMENT, CAPTURED", "COLLECTED ALONG THE WAY", "IN YOUR OWN WORDS") sit above almost every heading. They are decoration, not information.
- **Sparkle icons** mark anything the AI did.
- **Layout.** A grid of rounded cards with pill tags. Memos have no order or number, so the library is hard to scan.
- **Copy.** It's comforting but vague ("Messy ideas welcome", "Finding the words…", "Give it somewhere to go"). It hides the useful facts: how long a memo is, its state, and when it was recorded.
- **Hierarchy.** On the home page the recorder and the hero text compete for attention, and the waveform is decoration rather than a level reading.

All three directions below drop every one of these. They have no eyebrows, sparkles, italic display serif or rounded card grid, and their copy states facts.

## A · Take Sheet (recommended)

**Idea:** a recorder you operate. Every memo is a numbered take in a dense log, the transport stays on screen, and the detail view is a time-coded transcript.

- **Type:** Barlow Condensed SemiBold for readouts, take numbers and column heads. Barlow for titles and body. IBM Plex Mono for timecode, lengths and dates. Fallbacks: DIN Condensed / Helvetica Neue / Menlo.
- **Color:** ground `#17181A`, panel `#212326`, rule `#34373B`, readout `#E8E6DF`, dim `#8E918F`, signal yellow `#FFD21A` (timecode while recording, markers, the quote), record red `#FF4433` (only the record control).
- **Layout:** a transport strip (REC, a large `00:01:42` timecode, a 24-segment level meter, MARK), then a full-width live lane, then the log table (`# · date · title · tags · length`).
- **Recording:** the timecode turns yellow, the meter moves, bars scroll right to left, and **MARK** drops numbered yellow markers in the lane. After you stop, a review row shows the take number, length and mark count, with Discard and Save take.
- **Detail:** the take number and title, a scrubber with a tick at each transcript segment (the quote's tick is yellow), and the transcript as rows with timecodes. Click a row to seek. The right column has the summary, the timestamped quote, and Turn into: to-do list, post for X, blog outline.
- **Mobile:** log rows collapse to two lines. REC and MARK move to a sticky bottom dock in the thumb zone.
- **Precedent:** handheld field recorders, broadcast take sheets, studio session logs.
- **Tradeoffs:** it's dark and dense, so long reading is less comfortable. MARK is a new feature beyond P0 (it would store timestamps with the recording).

## B · Margin Notes

**Idea:** the words are the product. The library is a day-by-day log with times in a ruled red margin. In the detail view the transcript is the player: tap a sentence to hear it, and the pull-quote is underlined where it was said.

- **Type:** Charis SIL for all text (a Charter-based text serif; fallback Iowan Old Style, Charter, Cambria), regular and bold only, never italic. IBM Plex Mono for timestamps.
- **Color:** paper `#F4F5F6` (a cool, neutral off-white, not beige), ink `#15171B`, dim `#676B73`, rule `#DADDE2`, margin red `#D23B2E`, now-playing highlight `#D7EBFF`.
- **Layout:** a 104 px margin column for the day and time, a 1 px red rule, then the text column. Each entry has a title, a one-line summary and the quote.
- **Recording:** a single ink oscillograph line draws across the new entry for today, with the elapsed time next to it. After you stop, "Unsaved recording. Save and transcribe · Discard".
- **Detail:** a sticky hairline player, a title, the summary in larger text, the to-do draft as a numbered list, then the transcript paragraphs. The current sentence is highlighted, and the margin marks where it was "quoted". Turn into is one sentence of links.
- **Mobile:** the margin folds into inline timestamps and day headings, and Record sits in a full-width bottom bar.
- **Precedent:** interview and hearing transcripts with timestamps in the margin, and the margin line of a ruled notebook.
- **Tradeoffs:** best for re-reading. It is the closest in spirit to the current serif look, so it needs strict rules (no italics, no eyebrows, cool paper) to avoid sliding back. Recording is less prominent, so quick capture is weaker.

## C · Channels

**Idea:** capture first, with one thumb. A big record pad sits in the thumb zone, and memos are filed into five numbered color channels, like radio presets. You can press a channel while you're still talking.

- **Type:** Jost (variable, Futura-like) for display, numbers and buttons. Cabin (humanist, Gill-like) for body. Fallbacks: Futura, Century Gothic / Gill Sans, Seravek.
- **Color:** white `#FFFFFF`, ink `#0F0F0F`, and record `#FF4F00`, which is used only for recording. Channels: 1 home `#FFB800`, 2 work `#1E4DFF` (white text), 3 music `#00A676`, 4 family `#E0338A`, 5 running `#00B8D9`. All other channels use black text.
- **Layout:** a preset row (0 All, 1–5), then list rows with a 10 px channel bar, 2 px black borders and square corners. On desktop the record pad is a square to the right; on mobile it's a sticky bottom slab.
- **Recording:** the pad turns orange and shows a large counter and thick bars. Tapping a preset files the recording now. After you stop: "Filed to 2 Work", with Discard and Save.
- **Detail:** a band in the channel color with the title, a 64 px play button, thick waveform bars, the summary, **Do next** checkboxes with large tap targets, one large quote, and three Turn into tiles. The transcript is folded away and opens during playback.
- **Mobile:** this is its native shape. Presets scroll sideways and the pad stays at the bottom.
- **Precedent:** car-radio preset buttons, transit-line color coding, and the single large key on a walkie-talkie.
- **Tradeoffs:** strongest for 5-second captures on a phone. It needs a fixed mapping from AI tags to at most about six channels, which is a product decision. The loud color can tire you during long reading, and transcripts come second. Checkbox state is beyond P0, where the to-do list is a saved text draft.

## Fonts

All fonts are free Google Fonts. Trope fonts (Inter, Geist, DM Sans, Space Grotesk, Fraunces, Newsreader, Playfair, Instrument) were left out on purpose.

| Direction | Fonts | Closest system equivalent |
|---|---|---|
| A | Barlow Condensed 600, Barlow 400/600/700, IBM Plex Mono 400 | DIN Condensed, Helvetica Neue, Menlo |
| B | Charis SIL 400/700, IBM Plex Mono 400 | Charter / Iowan Old Style, Menlo |
| C | Jost (variable), Cabin 400/700 | Futura, Gill Sans |

## Recommendation

**Go with A · Take Sheet, and borrow two ideas from B.**

A is the furthest from the current trope set and the most honest about what the app is: a personal recording tool whose state (recording, length, processing, take number) is the information that matters. It scans fastest once you have dozens of memos. I'd add B's tap-a-sentence-to-seek (A's transcript rows already do this) and B's quote-in-context underline. If you mostly record on your phone while walking, choose **C** instead. B is the safest choice, but it's also the one most likely to drift back toward the current look.

Pick a direction, or a combination, before any production changes. After you choose, implementation would mean: loading the chosen fonts with `next/font/google` (self-hosted at build time, so browsers never contact Google), CSS tokens replacing the current `:root`, and component markup changes in `memo-library`, `recorder`, `memo-detail` and `login`. P0 behavior stays the same.

## Limitations of this demo

- **Fonts:** all fonts are Google Fonts under the SIL Open Font License, embedded in the HTML as Latin-only WOFF2 files (the file is about 345 KB). They render with no network access. The page confirms that each family loaded and would name the fallback if one failed. Non-Latin text falls back to system fonts.
- **Simulation:** the waveform, level meter, playback and transcript timing are simulated with random and seeded data at 1× speed.
- **Beyond P0:** MARK (A), channel filing and checkbox state (C), and saved-draft text are concept features. The login screen isn't mocked, but each direction's type and color would apply to it directly.
- **Testing:** the file wasn't checked in a real browser. I only syntax-checked the script and ran a stubbed-DOM test that exercises every direction, device, screen, recording and playback state.
