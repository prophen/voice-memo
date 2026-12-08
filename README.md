# Thoughtjar

A private place to record a thought, replay it, and turn it into something useful.

**Live at [thoughtjar.app](https://thoughtjar.app)**

Record a voice memo and Thoughtjar transcribes it, gives it a title, summary, tags and a verbatim pull-quote, and can turn it into a to-do list, an X post or a blog outline. Ask Pip, the app's voice assistant, anything about your memos, out loud or typed, and it answers with citations to the words you actually said.

## Features

- **Recorder** with a live waveform. A recording saves and processes as soon as you stop. WebM/Opus is preferred, with MP4/M4A and Ogg fallbacks. Recordings are capped at 15 minutes or 15 MiB.
- **Transcript, title, summary, tags and an exact quote**, plus tentative mood and energy labels backed by quotes.
- **Spelling corrections:** edit a ready memo’s transcript or summary with Save/Cancel, or use Check spelling for AI suggestions you can review and undo before saving. Automatic checks support up to 20,000 characters; manual edits support 100,000. Saved corrections update shared text and future searches and recaps. Before saving, review detected word substitutions. “Apply throughout this memo” is enabled by default and updates matching whole words in the transcript, summary, title, quote, and tags, including capitalization variants. Turn it off to edit just the selected field. Insertions, deletions, and ambiguous substitutions are not propagated; saved drafts and already-sent emails stay unchanged.
- **Drafts:** to-do list, X post (280 characters max) and blog outline, saved with the memo.
- **Ask and Pip:** typed or spoken questions across your whole library, with verbatim supporting citations and optional spoken answers.
- **Morning rewind:** a recap of yesterday's memos, prepared when you open the app.
- **Calendar reminders:** pull an action out of a memo and download it as an `.ics` event.
- **Full-text search** across titles, tags, summaries and transcripts.
- **Sharing:** opt-in, revocable public links that expose a memo's text only, never its audio or drafts.
- **Email** a transcript (and optionally its summary) to one recipient.
- **Accounts:** email/password sign-up with verification, password reset and sign-out everywhere. Each user sees only their own memos.

## Stack

- React and TypeScript with tRPC and Tailwind CSS, scaffolded with create-t3-app.
- **Production:** a static Vite build plus a same-origin edge worker (`edge-dist/worker.js`).
- **Alternative runtime:** the original Next.js App Router server is kept as a fallback and for local development.
- [Harakumo](https://harakumo.com) provides auth, SQLite and private object storage.
- OpenAI handles transcription, text generation, speech and Pip's realtime voice. The server calls it directly, and provider keys never reach the browser.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for diagrams and [docs/SYSTEM-DESIGN.md](docs/SYSTEM-DESIGN.md) for the design rationale.

## Run locally

Requirements: Node 22.13 or later, npm, a Harakumo project (with one auth pool, one SQLite database and one bucket) and an OpenAI API key.

```sh
npm ci
touch .env.local          # then fill in the values below
npm run migrate           # applies the schema to your remote Harakumo database
npm run dev               # Next.js dev server
```

`.env.local` (all `.env*` files are gitignored):

```dotenv
HARAKUMO_API_KEY=          # project-scoped developer key
HARAKUMO_PROJECT_ID=
HARAKUMO_DATABASE_ID=      # numeric IDs, not names
HARAKUMO_BUCKET_ID=
HARAKUMO_AUTH_POOL_ID=
OPENAI_API_KEY=

# Optional
HARAKUMO_AUTH_CLIENT_SECRET=   # pool-scoped auth credential; falls back to HARAKUMO_API_KEY
OPENAI_TRANSCRIPTION_MODEL=    # default: gpt-transcribe
OPENAI_TEXT_MODEL=             # default: gpt-4o-mini
OPENAI_TTS_MODEL=              # default: gpt-4o-mini-tts
OPENAI_LIVE_MODEL=             # default: gpt-live-1.1
APP_URL=                       # base URL for Next.js metadata; defaults to https://thoughtjar.app
```

Without credentials, the app starts and shows which configuration is missing. Builds and unit tests need no credentials. There is no offline or fake-data mode, so `npm run migrate` and `npm run edge:dev` talk to your real Harakumo resources.

To run the production edge build locally, use `npm run edge:dev`. It serves at http://127.0.0.1:8787.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run check` | Lint and typecheck |
| `npm test` | Unit tests (Vitest) |
| `npm run edge:build` | Build the static UI and the edge worker into `edge-dist/` |
| `npm run edge:test` | Run the built worker in workerd against simulated providers (no real data, no email) |
| `npm run edge:prepare` | Check, test, build and run the worker integration suite: the pre-deploy gate |
| `npm run build` / `npm run test:smoke` | Next.js production build and HTTP smoke test |
| `npm run migrate` | Apply SQL migrations in `migrations/` (retry-safe) |

## Deploying

Run `npm run edge:prepare`, then deploy the `edge-dist/` folder to your Harakumo project with `harakumo deploy <project-id> edge-dist`. Set `OPENAI_API_KEY` (and any optional variables) in the project's environment, and redeploy after changing them. Pushing to GitHub does not deploy.

The builder enforces a 10 MiB bundle limit and scans the output for leaked environment values. See [docs/EDGE-MIGRATION.md](docs/EDGE-MIGRATION.md) for details.

If you host your own copy, set `APP_URL` and change the `og:image` URL in `src/spa/index.html`. The static edge build doesn't read environment variables, so that URL is hardcoded.

## Security and privacy notes

- Sessions use an `HttpOnly`, `SameSite=Lax` cookie that is `Secure` in production and lasts at most seven days. Every protected request re-verifies the session with the auth provider, so sign-out everywhere takes effect immediately.
- All SQL is parameterized and scoped to the verified owner. Audio is streamed through an authenticated same-origin endpoint, so signed storage URLs never reach the player.
- Each account gets 100 AI operations per day and 10 email sends per hour.
- Generated text is rendered as text, never as HTML.
- **Backups:** Harakumo has no point-in-time restore. Export the database periodically (`hk.databases.exportSql` or the dashboard), and back up the audio in Storage separately.

## Known limitations

- Automated tests run against simulated providers. They don't cover real email delivery, microphone quality on specific devices, or the host's production CPU limits.
- Live voice (Pip) over WebRTC hasn't been verified on a physical iPhone. Microphone sensitivity and OS audio interruptions vary by device.
- Interrupted uploads or failed cleanup can leave private orphaned audio objects, which occasionally need manual cleanup in Storage.
- The morning rewind is prepared when you open the app. Nothing is sent while the app is closed.

## More documentation

- [Feature behavior and limits](docs/DELIGHT-FEATURES.md)
- [Design decisions](docs/DECISIONS.md)
- [Changelog](docs/CHANGELOG.md)

## License

[MIT](LICENSE)
