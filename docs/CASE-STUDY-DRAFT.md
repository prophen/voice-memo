# Thoughtjar: building a place to catch a thought

I started with a voice memo app and a plan to build it on Harakumo. Getting it into a shape I wanted to use meant discovering a tool I had missed, changing the production architecture, debugging recordings, and repeatedly revisiting the design.

**Project:** Thoughtjar  
**Live app:** [thoughtjar.app](https://thoughtjar.app)  
**Stack:** React, TypeScript, tRPC, Vite, an edge worker, Harakumo auth/database/storage, and OpenAI. Originally built with Next.js.

Thoughtjar records a thought, transcribes it, and gives it a title, summary, tags, and a quote pulled from what you actually said. You can turn a memo into a to-do list, an X post, or a blog outline. Pip, its firefly assistant, answers typed or spoken questions about your memos with supporting quotes.

The interesting part of building it was how often a working feature revealed another decision I needed to make.

## I started without the MCP server

I connected the Harakumo CLI and followed my plan, manually adding the database and storage services. I had missed the MCP server at the beginning.

That belongs in the story because it describes the starting point honestly. I was already setting up the app before I had a complete picture of the tools available to help build it.

**Draft note — finish from firsthand experience:** What led me to find the MCP server, and what did I use it for afterward? The CLI and manual setup are confirmed; the effect of connecting MCP still needs my account.

## The app worked, but the server went to sleep

The first version used Next.js, scaffolded with create-t3-app. Harakumo provided the database and private audio storage, with accounts added as the app developed. OpenAI handled transcription and generated text.

The initial deployment packaged a precompiled Next.js app so the small hosting container did not have to compile it on startup. That addressed the build, but there was another problem: the server container slept after five idle minutes. The next visitor saw a starting page while it woke up.

For a voice memo app, that delay sits directly in the capture flow. You open the app because you have something to say, then wait for the app to become available.

I moved production to a static React frontend built with Vite, backed by a same-origin edge worker. The frontend could be served without waking the old server container. The worker still handled authenticated requests, audio, and AI calls.

Calling this a move to a static site needs that qualification. Thoughtjar still has accounts, private data, and server-side work. What changed was how the interface and API were delivered.

The migration reused the React components and shared backend logic. The database, storage, auth resources, and session cookies carried over. I also kept the Next.js runtime as a fallback, so reversing the hosting decision would not require rebuilding the app or moving its data again.

## A failed recording could mean several different things

One of the most useful debugging lessons came from looking closely at recordings that appeared to have failed.

The project notes record a six-second memo that decoded to digital silence. The transcription service returned an empty transcript. A separate sixteen-second upload had no object in storage. Those were different failures, even if both looked like “my memo didn't work” from the interface.

A generated-speech check made it through storage, transcription, summary generation, and the three draft formats. That gave us evidence that the configured pipeline could work. It did not explain every browser failure, and it did not justify changing the model or replacing credentials.

The fixes made the recording states more explicit: whether audio had uploaded, whether processing had succeeded, and whether speech was detected. Microphone guidance and error messages became part of the work too.

Playback exposed another problem. Some WebM recordings lacked duration metadata. Thoughtjar added duration information to new recordings and repaired older files locally for playback, preserving the originals. Then iPhone Safari exposed a gap in the repair path: it could reject the file before the metadata event that triggered the repair. The player needed to try a repaired copy on a load error as well.

“Record, save, play” sounds like one feature. Building it meant following the audio through capture, upload, processing, and browser playback, and keeping the interface honest about where something had stopped.

## Finding a design that belonged to the app

The early interface used cream, sage, a rust accent, an italic serif headline, rounded cards, and reassuring copy. The design notes called out how generic that combination felt. The waveform was decorative, and the recorder competed with the headline for attention.

I explored three directions: a recording take sheet, a transcript-focused layout, and a radio-inspired interface. The take-sheet direction made the recording state and memo library more concrete. Later, the Thoughtjar identity gave the app a different visual center: an amber jar and a glowing firefly.

The chosen theme paired a warm light mode, Porch Light, with a purple dark mode, Night Jar. The design brief specified typography, contrast, focus states, reduced motion, and recording states alongside the colors and artwork.

The jar also kept changing. Its waveform became a real microphone level display. Later, each memo recorded during the week became a firefly in the jar, with newer memos glowing brighter. Past weeks became a shelf of jars that filter the memo library.

That introduced another round of simplification. The shelf moved out of the recorder and into the memo log. The recording view lost its animated fill and kept the live waveform. The metaphor became more useful as the screen became less crowded.

Small revisions mattered too: increasing the logo size, adjusting the jar walls, fixing the mobile layout, and adding a persistent light/dark toggle. The visual identity emerged through those revisions.

## Pip needed more than a personality

The firefly became Pip, an assistant with a chat sheet, spoken responses, and live voice conversation. That made the mascot part of how someone uses their memo library.

It also created new ways for the app to be wrong.

Asking “What was my last memo about?” could surface an older memo because retrieval prioritized topical relevance. The fix gave the answering pipeline explicit recency information and ensured the newest memo was available as evidence for that question.

Deleting a memo raised a related issue: the conversation could still contain information from it. Deletion now resets Pip's conversation, closes an active voice session, and prevents pending answers from the previous conversation from resurfacing. A separate cache fix removes deleted memos from cached library views.

Pip's responses are scoped to the user's memos, with validated quotes supporting answers. Its voice and animation matter, but so does whether “last” means last and whether a deleted memo stays out of the next conversation.

## What this version represents

Thoughtjar now has a static frontend and edge API, a distinct visual identity, and a memo workflow that extends from recording to retrieval and reuse. Harakumo supplies the hosting and data services underneath it.

I also tested the app on an iPhone. That hands-on testing sits alongside the repository's automated checks for ownership, citations, audio ranges, session behavior, and the built worker running against simulated providers. The automated coverage does not establish microphone quality on every device, real email delivery, or production runtime limits.

Building Thoughtjar made me look at the connections between decisions. Hosting affected how quickly I could capture a thought. Audio handling affected whether a recording felt trustworthy. The visual metaphor affected how I organized the library. Adding a conversational assistant meant revisiting recency and deletion.

Those are the parts I want this case study to show: the initial plan, the places it met friction, and the decisions that followed.

---

## Editorial notes — remove before publishing

- **MCP section:** Add the discovery moment and one concrete example of what changed after connecting it. Do not infer time saved or capabilities used from the fact that the server exists.
- **Role:** Add how Nikema directed the work and which coding agents/tools were involved, in her own terms. Commit co-authorship alone does not establish the full collaboration story.
- **iPhone testing:** Nikema confirms testing on an iPhone. Add the flows tested, what happened, and whether this included Pip's live voice conversation. Older repository notes list live voice on a physical iPhone as unverified; confirm the scope before carrying that limitation into the published case study.
- **Images to select:** Early design versus current Thoughtjar; a weekly jar and memo shelf; a memo with transcript and quote; Pip answering a question with sources. Label design explorations as concepts. No new screenshots were captured for this draft.
- **Possible portfolio card:** “I built a voice memo app on Harakumo, then changed its hosting, followed recording failures through the pipeline, and turned a jar and firefly into the interface.”
- **Evidence boundary:** This draft uses repository documentation and commit history, plus Nikema's accounts of the initial CLI setup and iPhone testing. No additional production verification was performed while preparing this draft. It does not report user research, adoption, or measured performance gains.
- **Style reference:** [Nikema's portfolio](https://work.nikema.dev/) and its [MotionBrief field notes](https://work.nikema.dev/case-studies/motionbrief).

### Source map for editing

- Product scope and current limitations: [README](../README.md).
- Sleeping container, migration, preserved resources, runtime checks: [edge migration](EDGE-MIGRATION.md).
- Silent recording, missing upload, diagnostic evidence, metadata repair: [decisions](DECISIONS.md).
- Early visual critique and three concepts: [design directions](../design-explorations/directions.md).
- Porch Light / Night Jar, accessibility, assets: [theme brief](../design-explorations/thoughtjar-theme-brief.md). This is a historical brief; some proposed behavior changed later.
- Weekly jars and deletion behavior: [changelog](CHANGELOG.md), commits `550d6ea`, `e3f9fd4`, `0ce734a`, `1a4358c`, and `b0c0190`.
- Safari repair: commit `c5a9533`.
- Latest-memo retrieval: commit `b2c6186`.
- Pip chat and scope: commits `83d8367` and `2b9b175`.
