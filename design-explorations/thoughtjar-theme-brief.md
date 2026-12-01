# Thoughtjar theme brief, v2

Goal: make the app as warm as the Thoughtjar logo (amber waveform jar, rounded lowercase wordmark, glowing firefly mascot). This is a visual pass only. Don't change features, data or routes, and keep it compatible with the no-sleep migration (styling only, no new server code).

**Reference mockup:** `design-explorations/thoughtjar-final.html`. Use the Light/Dark toggle and the screen tabs, or deep links such as `#dark/recording/phone`. Layout, spacing and states should match it. Where this brief and the mockup disagree, follow this brief.

Changes from v1:
- The direction is now chosen: **Porch Light** (light), with **Night Jar** colors as the dark mode on the same layout.
- Corners are subtle. There are no pill buttons anymore.
- Two contrast fixes: secondary button text and the focus ring.
- The setup notes now match this repo: plain CSS classes in `globals.css`, and self-hosted fonts for both the Next and edge builds.

## 1. How this repo is styled

- The repo is on Tailwind **v4**, but the components barely use utility classes. They use plain classes (`btn`, `panel`, `rec-btn`, `turn-buttons`…) defined in `src/styles/globals.css`, and the current `:root` holds the dark "Take Sheet" tokens. Replace those tokens and restyle the existing classes. Don't rewrite the components into utility classes.
- Put the tokens in `:root` as CSS custom properties, and mirror them in `@theme` so utility classes also work where they're already used.
- **Fonts must be self-hosted.** The edge SPA (`src/spa/fonts.css`) loads woff2 files from `src/app/fonts/`, and `layout.tsx` uses `next/font/local`. Add Nunito 700/800 and Inter 400/500/600/700 (Latin woff2, plus the OFL license files) to `src/app/fonts/`, and register them in both places. Don't use `next/font/google`. Remove Barlow, Barlow Condensed and IBM Plex Mono once nothing references them. `src/app/_og/` uses its own `.woff` copies, so leave those alone (see §8).

## 2. Tokens

```css
:root {
  /* palette */
  --cream: #FFF8EC;  --cream-100: #FFFDF7;  --cream-200: #FBEFD9;  --cream-300: #F3E1C2;
  --amber: #E38D24;  --amber-600: #C9761A;  --amber-700: #A65F14;  --amber-800: #8F5210;  --amber-100: #FCE9CF;
  --glow: #FFE27A;   --glow-soft: #FFF3C4;
  --ink: #3B2A1A;    --ink-muted: #7A6450;
  --night: #2E2470;  --night-900: #1E1850;  --night-muted: #C8BFEA;

  /* radii: slightly rounded rectangles */
  --r-chip: 6px;    /* tags, transcript row highlight */
  --r-ctl: 8px;     /* buttons, inputs, search, Turn-into tabs, draft box, toast */
  --r-card: 10px;   /* cards, memo rows, player, quote block */
  --r-lg: 12px;     /* recorder panel, sign-in card */
  /* the record button and the play button stay circular (50%) */

  --shadow-warm: 0 4px 20px -6px rgba(166, 95, 20, 0.25);
  --shadow-glow: 0 0 0 6px rgba(255, 226, 122, 0.45), 0 0 24px rgba(255, 226, 122, 0.7);

  --font-display: Nunito, ui-rounded, system-ui, sans-serif;
  --font-sans: Inter, system-ui, sans-serif;
}
```

`#E38D24` is THE brand amber. Use it exactly for the jar, wordmark, firefly body and primary buttons. Don't add other oranges.

### Semantic roles (light, then dark)

| Role | Light | Dark |
|---|---|---|
| page background | `cream` | `night-900`, with a soft radial lift of `#2A2170` at the top |
| card / panel | `cream-100`, 1px `cream-300` border, `shadow-warm` | `night`, 1px `rgba(255,248,236,.12)` border, `0 12px 32px -14px rgba(0,0,0,.6)` |
| sunken (search, inactive tabs) | `cream-200` | `#3A2F86` |
| inset (draft box, inputs) | `cream`, `cream-300` border | `night-900`, `rgba(255,248,236,.22)` border |
| body text | `ink` | `cream` |
| secondary text | `ink-muted` | `night-muted` |
| primary button | `amber` bg, `ink` text, hover `amber-600` | same |
| secondary button | `amber-100` bg, **`amber-800`** text | `rgba(227,141,36,.2)` bg, `#F7BE72` text |
| chip / tag | `glow-soft` bg, `ink` text | `rgba(255,226,122,.14)` bg, `glow` text |
| links | `night` | `glow` |
| focus ring | 2px **solid** `night`, 2px offset | 2px solid `glow`, 2px offset |
| danger text | `#9B2C1F` | `#FFA08F` |
| quote block | `glow-soft` fill | `night` fill, 1px `rgba(255,226,122,.35)` ring and a soft glow, quote text in `glow` |
| current transcript row | `glow-soft` | `rgba(255,226,122,.13)` |

Dark mode follows `prefers-color-scheme`. Update `viewport.themeColor` in `layout.tsx` and `theme_color`/`background_color` in `manifest.ts` (currently `#17181A`) to `#FFF8EC` for light and `#1E1850` for dark (use the media-query form of `themeColor`), and set `colorScheme: "light dark"`.

No cool grays, pure black, or default blue anywhere.

## 3. Type and spacing

- Nunito 800: headings, the recording timer, the day group labels, the wordmark if it's live text. Nunito 700: memo titles in lists.
- Inter: everything else. Use tabular numbers for lengths, times and timers.
- Sizes from the mockup: memo title on detail 36px (28px on phone), section headings 17px, list titles 18px, body 16px, summary 17.5px, meta 14 to 15px.
- More whitespace than the current UI, and soft shadows instead of hard borders.

## 4. Layout (Porch Light)

- **Header:** logo left, "Ask your memos" (secondary button) and Sign out right. Keep the existing sign-out behavior and the hosting note.
- **Home:** one centered column, about 720px wide.
  1. A recorder panel (`--r-lg`) with the jar, the firefly beside its lid, the record button (84px circle, mic icon in `ink`) and a "Record" label.
  2. "Your memos" with a filter field, then memos **grouped by day** ("Today", "Yesterday", "Thu, Nov 27"). Each memo is a card with the title, a one-line summary, tags, and the length and time on the right.
- **Memo detail:** back link, title, meta line (date and time · length · #take number), tags, then the player (play circle, waveform scrubber with a tick per transcript segment, the quote tick in amber), Summary, Quote (with "Said at 0:52" seeking the player), Turn into (To-do list / Post for X / Blog outline tabs, draft, Save draft and Copy), Transcript (collapsible, rows with timestamps, click to seek, the quote underlined in amber), then Tools (Calendar reminder, Public link, Email, Delete).
- **Sign in:** a centered card with the firefly, logo, "Sign in", email, then "Send code". The code step uses a "Six-digit email code" field and a "Use a different email" link.
- **Phone:** the same column with 16px gutters. Header action labels collapse to icons with `aria-label`s.

## 5. States

- **Recording:** the record button turns into a stop square and pulses with `shadow-glow`. The jar window fills with `glow` from the bottom as time passes, with opacity following the input level. A large Nunito timer and a row of level bars appear, the panel gets a warm radial glow from below, and the status text reads "Recording. Tap to stop and save." In dark mode the timer is `glow` with a soft text shadow.
- **Transcribing:** the jar stays partly filled, the firefly's glow pulses (this replaces any spinner), the text reads "Transcribing your 1:42 memo…", and the new memo appears at the top of today's group with a 2px `glow` ring and the same small firefly badge.
- **Empty:** a floating firefly, "Your jar is empty. Catch a thought.", one supporting line, and the record button.
- Every glow state has a text label as well. Under `prefers-reduced-motion`, stop the pulse and float animations and show a static glow.

## 6. Brand assets

Files are in `public/thoughtjar/`. The PNGs have clean transparency, so they work on cream and on night.

| File | Use |
|---|---|
| `horizontal-trim.png` (1227×608) | Header lockup, about 52px tall, which makes the jar about 36px. `alt="Thoughtjar"`. |
| `stacked-trim.png` (698×972) | Sign-in card, about 150px tall. |
| `horizontal.png`, `stacked.png` | The originals, with wide transparent padding. Keep them as source files. |
| `horizontal.svg`, `stacked.svg` | **Don't use these.** They are auto-traced (VTracer) and have red and black speckles and a ragged waveform. |

- Render with `next/image` and give it width and height so the layout doesn't shift. In the edge SPA, use a plain `<img>`.
- **Color mismatch:** the logo PNGs are about `#E5750A`, while the UI amber is `#E38D24`. Next to each other, the header logo looks redder than the buttons. Either re-export the logo in `#E38D24` (recommended, since ink on `#E38D24` is 5.3:1 and ink on `#E5750A` is only about 4.5:1), or accept the difference. Don't switch the UI amber to match the PNG.
- A real vector logo (designer-made SVG) is still wanted for crisp scaling. Until then the trimmed PNGs at 2× or more are fine.
- The recorder jar is inline SVG so its glow fill can animate. The firefly is the final PNG art, never a redrawn SVG.
- Firefly art (final): `public/thoughtjar/firefly.png` in light mode and `firefly-glow.png` in dark mode, switched with `<picture>` by `prefers-color-scheme`. App icons (`icon.png` 512, `apple-touch-icon.png` 180, `favicon.ico` 16/32) use the glow firefly on `#2E2470`.

## 6a. Rename to Thoughtjar (confirmed)

The product name is **Thoughtjar**, written with a capital T in prose and titles. The logo wordmark stays lowercase. Replace "Voice Memos" in:

- `src/app/layout.tsx`: `applicationName`, `title.default`, `title.template` (`%s · Thoughtjar`), `appleWebApp.title`, and the `openGraph` and `twitter` titles and `siteName`.
- `src/app/manifest.ts`: `name` (and add `short_name: "Thoughtjar"`).
- `src/edge/worker.ts:50`: the manifest `name`.
- `src/spa/index.html`: `<title>`, `og:title`, and the `<noscript>` text.
- `src/spa/main.tsx:78` and `src/components/login.tsx:29`: `document.title`.
- `src/components/brand.tsx`: replace the text with the logo image (§6).
- `src/components/shell.tsx:54`: the footer, which becomes "Thoughtjar. Private to your account. Recordings up to 15 minutes."
- `src/components/memo-library.tsx:40`: the screen-reader `h1` becomes "Your memos".
- `src/lib/calendar.ts:39`: `PRODID:-//Thoughtjar//Reminders//EN`.
- `src/app/_og/social-card.tsx`: the text only. The full social-card restyle is still out of scope (§8). `public/social-card.png` has the old name baked in, so regenerate it or flag it.
- README headings.

Outside the repo, which Nikema has to do: the email sender name in Harakumo is still "Voice Memos". The domain `voicememo.harakumo.app` doesn't change in this pass.

## 7. Accessibility checks (must pass)

- `ink` on `amber` 5.3:1. `ink` on `cream` 13:1. `ink-muted` on `cream` 5.3:1. `amber-800` on `amber-100` 5.2:1 (the v1 `amber-700` was 4.1:1 and failed).
- Focus ring: solid `night` on cream (v1's `night/40` was 2.3:1 and failed the 3:1 rule for focus indicators).
- Dark: `cream` on `night` 13:1, `night-muted` on `night` 7.5:1, `amber` on `night-900` 6.2:1.
- Never white text on amber (2.6:1).

## 8. Out of scope for this pass

- The OG/social card (`src/app/_og/`). It uses its own font files and has a separate deploy risk: server modules must not read `src/` at import time, because the deploy package ships no `src/`.

## 9. Done when

- No old Take Sheet tokens, cool grays, or default blue remain in `globals.css` or the components.
- No "Voice Memos" left in `src/` (`grep -rn "Voice Memos" src` returns nothing).
- Sign-in, recording, transcribing, empty, memo list, memo detail, Turn into, tools and "Ask your memos" all use the palette in both light and dark.
- `npm run check`, `npm test` and `npm run edge:build` pass.
- Screenshots of those screens, in light and dark at desktop and phone widths, are shared for review.
