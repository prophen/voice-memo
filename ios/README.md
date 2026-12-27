# Thoughtjar for iPhone

An initial SwiftUI client, targeting iOS 17+, with native AAC recording and a shared Swift package suitable for a later Watch client. This is a development foundation, not an App Store release. The iPhone target passed an unsigned iOS Simulator build and a signed physical-device build with Xcode 27.2 on December 8, 2026. The signed app was installed and launched successfully on an iPhone 12 Pro Max using devicectl. After the mobile API deployment, the user confirmed sign-in, recording, sync, and transcript viewing on that iPhone, followed by successful short and extended lock-screen recording checks. These are user-reported physical-device results; no simulator runtime was installed at build verification time.

## Local listening during an Apple age check outage

On iOS 26.2 and later, **Listen on this iPhone** appears when the age service is unavailable and Keychain still holds the matching verified session. Face ID, Touch ID or the device passcode unlocks playback. Only readable audio for that account and server appears. Sign-in, sync, uploads and AI stay paused. **Lock** and backgrounding stop playback and require a fresh unlock. Signing out removes the saved session.

A confirmed restriction or a declined age request blocks local listening across launches until a successful eligibility check. The app stores a restriction flag on the device, without saving an age range.

For release testing, use a provisioned iPhone with saved audio. Check failed and cancelled device authentication, a successful unlock, backgrounding during playback and during authentication, and a retry after connectivity returns. Verify that a second account’s audio stays hidden and that missing files cause no downloads. Confirm that signing out removes the listening option. Simulator tests use synthetic audio and simulated authentication.

## Open and run

1. Install full Xcode and its iOS platform support. Open Xcode once to finish setup. Select Xcode in Settings → Locations → Command Line Tools.
2. Install XcodeGen (`brew install xcodegen`) if unavailable.
3. From the repository root, run `xcodegen generate --spec ios/project.yml`. Open `ios/Thoughtjar.xcodeproj`.
4. Select your signing team and, if necessary, a unique bundle identifier. Choose a physical iPhone and run the Thoughtjar scheme. A simulator can exercise screens but cannot prove lock-screen audio or interruption behavior.
5. The configured server is `https://thoughtjar.app`. The `/api/mobile/v1` endpoints are live in production deployment 227 (source commit `678e10e5f7cad696cab1abaa2d08fb7af653846a`). To use a separate deployed development backend, change `ThoughtjarServerURL` in `project.yml` and regenerate. Only HTTPS origins are accepted; do not put service keys in the app.
6. Sign in using a verified account. **Create an account** and **Verify email** (including resend) require the [mobile signup service](https://github.com/prophen/voice-memo/pull/77) on the configured server. **Reset your password** requires the [mobile reset service](https://github.com/prophen/voice-memo/pull/80).

Generated Xcode project and Info.plist files are ignored. `project.yml` is the source of truth. Signing team settings are local. The AppIcon asset set uses a single opaque 1024×1024 PNG adapted from `public/icon.png`. Distribution configuration remains release work.

## Signup — offline QA

Contract: [mobile signup at 3703c4f](https://github.com/prophen/voice-memo/commit/3703c4f800a6db57c624698723936dd86a5a78d0).
From the iPhone PR revision on macOS with Xcode 26 and XcodeGen installed:

```sh
git rev-parse HEAD
swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --signup
xcodegen generate --spec ios/project.yml
xcodebuild -project ios/Thoughtjar.xcodeproj -scheme Thoughtjar -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

The focused check intercepts every request with a local URLProtocol. Expect
“Passed offline signup, verification, resend and verified sign-in checks.”
It exercises invalid input, offline and malformed responses, wrong/expired
codes, throttling, and retry with a leading-zero code. Signup and resend
must give the same conditional notice. Verification returns to sign-in;
only a verified login can supply a session. The build does not launch the
app. Do not use a real account or send email for these checks.

Source walkthrough: **Create an account** → show/hide password → **Create
account** → **Resend code** or **Verify email** → **Continue to sign in**.
Check the separate **Verify email** entry for returning users. Confirm that
only the email carries back to sign-in and the sample and native reset remain
available. This is not a layout, delivery or device test.

### Password reset — offline QA

Use the iPhone revision pinned in the reset PR and the same Mac commands
above. The `--signup` suite also prints “Passed offline password reset checks.”
It matches the [reset contract at 19df48d](https://github.com/prophen/voice-memo/blob/19df48d30445c7edba03e56576a5ead70d560ec4/ios/README.md#L203-L212):
only email goes to `forgot-password`; `reset-password` adds the six-digit
string and untrimmed new password. Neither returns a usable session.

Trace **Reset your password** → **Send reset code** (conditional notice)
or **I already have a code** → **Change password** → **Continue to sign in**
in source only. Check that the sign-in password is cleared, not prefilled.
Fixtures cover invalid input, expired code, requesting another code,
throttling, offline and negative acknowledgements, leading zeros and
ignoring an unexpected token before separate verified sign-in. No launch,
Simulator, device, account, service or email delivery is needed.

## First-use sample — offline QA

Use the normal Thoughtjar scheme, not LocalCall. Record the exact revision with
`git rev-parse HEAD`. The fixture is the existing public Saturday market example
from the web landing page (source revision `6ba16555edbe27e8ab980dee3c82d85b07a145a6`).
The app bundles that M4A directly; the JSON snapshot omits the web audio path.
The parity test pins the audio checksum and compares all text and timings.

From the repo root with dependencies already installed:

```sh
npm test -- tests/ios-sample-memo.test.ts  # FFmpeg decode skips if unavailable
# macOS, with Xcode and XcodeGen; no boot or install
swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --sample
xcodegen generate --spec ios/project.yml
derived=$(mktemp -d)
xcodebuild -project ios/Thoughtjar.xcodeproj -scheme Thoughtjar -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$derived" CODE_SIGNING_ALLOWED=NO build
app="$derived/Build/Products/Debug-iphonesimulator/Thoughtjar.app"
cmp public/thoughtjar/sample-memo.m4a "$app/sample-memo.m4a"
cmp ios/Thoughtjar/sample-memo.json "$app/sample-memo.json"
```

Report **availability** separately from **playback**. Bundle checks, decoded samples,
transcript timing and a visible Play button do not prove audible output.

1. For a later UI check, use a clean, offline, signed-out iPhone 17 / iOS 26.5 test install. On **Sign in → Explore a sample memo**, expect **Sample memo**, the local-only notice, play control, bakery summary, quote, tags, mood, energy and 13 transcript lines. No microphone prompt, account, upload, edit or save action. Close with **Done** and reopen; it starts at zero.
2. With a synthetic empty library, the same button appears under **Your jar is empty**. A filtered no-results state or populated library must not show it. Compare library IDs, local recording files and request logs before/after: no sample row, changed recordings or sample requests.
3. Only on an audio-capable test run, confirm audible speech, pause/resume, seek to 0:20 (sourdough quote highlighted), completion and replay. Backgrounding pauses without auto-resume; dismissing stops playback. Without an output route, mark playback **unverified**, not passed. Text should remain readable if playback fails.

## Files import

Choose **Import audio from Files** on the recorder card. The original (up to 15 MB and 15 minutes) is saved under **On this iPhone** for the signed-in account before sync. Export uses the original; the Files source can be removed after import.

MP3, audio-only M4A and WAV must decode on the device. Ogg and WebM support single-stream mono/stereo Opus with constant packet duration, mapping family zero and zero gain. Continued Ogg packets and laced WebM blocks aren't supported. Thoughtjar rewraps supported Opus packets as CAF for validation and playback only. Export other codecs as M4A first.

On macOS with Swift and FFmpeg (libopus), run `ios/scripts/check-imports.sh` from the repository root. It generates temporary sine tones for all five containers and runs offline checks with a mock transport, without a microphone, audio output or Simulator.

## Build storage on Expansion

When `/Volumes/Expansion` is mounted, project generation configures this project's Xcode workspace to use `/Volumes/Expansion/Developer/Thoughtjar/DerivedData` for build products, intermediates, indexes, and logs. The post-generation script reapplies the setting whenever XcodeGen regenerates the project, preserving other workspace settings. Without the volume, it warns and leaves Xcode's default build storage unchanged.

The command-line examples below explicitly use the same external Derived Data location. Standalone Swift core checks use `/Volumes/Expansion/Developer/Thoughtjar/SwiftPM` for their build directory. Use that `--scratch-path` option when running Swift package commands; plain `swift run` still defaults to a local `.build` directory.

This configuration is specific to Thoughtjar and does not change other projects or Xcode's global preferences. It does not relocate simulator runtimes, installed SDKs, archives, global compiler/package caches, or existing local build output. Those can still consume internal storage. An unsigned iOS Simulator build has been verified using this external Derived Data location.

## TestFlight build numbers

Every app build sets the bundled `CFBundleVersion` to the current UTC Unix timestamp in seconds. To supply a build number from CI or an upload workflow, set `TESTFLIGHT_BUILD_NUMBER` to a positive integer before building; the same value is used in the app's bundle metadata. Use a new, larger number for each App Store Connect upload.

## Native visual design

The recorder, library, memo detail, sign-in, and account sheet now share the web app’s cream/amber palette and violet dark appearance. The jar is drawn in SwiftUI using the proportions and resting waveform from `src/components/mascot.tsx`; the firefly images and licensed Nunito ExtraBold font are bundled from the web assets. Body text uses the native system font. Headings scale with Dynamic Type, content scrolls at larger sizes, and the decorative artwork is hidden from VoiceOver.

### Recorder jar — offline Mac QA

From the exact commit linked in the recorder jar PR, with Xcode 26 and XcodeGen installed, run from the repository root:

```sh
git rev-parse HEAD
swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --microphone
swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --library
xcodegen generate --spec ios/project.yml
xcodebuild -project ios/Thoughtjar.xcodeproj -scheme Thoughtjar -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

Expect microphone and library checks to pass and the unsigned build to succeed. No launch, account, service, microphone or device is needed. The synthetic microphone checks cover silence, speech, clipping, invalid input, outward level history and reset. While recording, only the recorder jar replaces weekly fireflies with bars. Reduce Motion keeps those bars static; the separate accessible microphone meter stays live. On stop, including while saving, expect weekly fireflies or the resting logo for an empty week.

**Record** focuses on capture, the elapsed timer, active microphone, and stop/save. **Library** holds memo cards and a collapsible **On this iPhone** section with the original local timestamps, statuses, audio export, and sync action. Account controls are in the top-right account button. Debug sync controls are collapsed below the screen content and remain compiled out of Release. No recorder, storage, authentication, or sync implementation was changed for this design pass.

Validation on December 9, 2026: signed Debug device build and unsigned Release build passed; all six Swift core checks passed; Release binary inspection confirmed debug controls/hooks are excluded and the font/artwork are bundled. Nunito’s PostScript name was verified. The signed Debug app was installed on the iPhone 12 Pro Max; automatic launch was blocked because the phone was locked. Open Thoughtjar after unlocking to review it. Physical-device visual review (light/dark appearance, larger text, and screen transitions) remains pending; no simulator runtime is installed. The interrupted transfer check was not part of this visual change.

### Appearance and parity roadmap

The user approved the initial native visual design on December 9, 2026. A top-left **Appearance** menu now offers **System**, **Light**, and **Dark**, including on sign-in. The device-local preference persists across launches and applies to the navigation hierarchy and presented sheets; System remains the default. This change passed signed Debug and unsigned Release builds and was installed and launched on the iPhone 12 Pro Max. Manual switching/persistence review remains pending. Recording and sync code were not changed.

See [FEATURE-PARITY-PLAN.md](FEATURE-PARITY-PLAN.md) for the source-audited feature inventory, phased implementation order, backend dependencies, and acceptance criteria. Typed Ask Pip is available in this client. Spoken answers, morning rewind and live conversation remain planned.

### OpenAI permission on iPhone

On a fresh install or upgrade, the standard app waits for explicit permission before uploading pending recordings and imports or calling OpenAI features. **Keep recordings on this iPhone** allows local capture, playback and export. **Allow OpenAI processing and sync** starts sync for pending audio and enables future uploads, processing retries, Pip, recaps, drafts and reminders. The choice is versioned and scoped to the server and account in local preferences. Account deletion clears it.

For release testing, decline first, record and import audio, relaunch and check that no upload or AI request leaves the device. Allow processing in Account, verify each item syncs once, then choose **Stop sharing with OpenAI**. Verify that new recordings stay local, existing memos still play and another account gets its own choice. Use the standard scheme for these checks. The isolated local upload and Pip fixtures bypass this prompt.

### Typed Ask Pip (#14)

**Backend prerequisite:** release the Worker with `POST /api/mobile/v1/memos/ask` before using this client against production. No migration or new client key is required. The adapter uses the verified bearer session and the same library, quote checks and daily AI quota as web. Only this endpoint accepts up to 256 KiB to accommodate six turns of escaped JSON.

Open **Ask Pip** under **Your memos** or in a memo’s details. Both search the whole processed library. The sheet keeps the conversation in memory when dismissed; each question includes the device time zone and at most six prior question/answer pairs with source IDs, not the source transcripts. Use the compose icon (**New conversation**) to clear it. Reset invalidates pending replies but does not undo provider usage.

**Device checks before release** (use test accounts and a matching backend):

1. Record two distinct plans, wait for processing and ask about both. Follow up with “Which comes first?” Check each dated quote against the linked transcript, then return to the chat.
2. Ask about a missing topic. Go offline, send another question and check that the draft survives. Reconnect and retry. Check the quota message with a limited account.
3. Reset while a response is pending. Reopen from memo detail and verify the old reply does not appear. Delete a cited memo on web and check the missing source and subsequent question.
4. Sign out during an outstanding request after dismissing the sheet. Sign in as another user and verify no draft, answer or citation carries over. Revoke the session and check the sign-in prompt.

## Implemented slice

- SwiftUI sign-in, recording, searchable paged library with local week filters and daily groups, summary and transcript screens.
- Keychain session storage, token revocation on sign-out everywhere, and no browser cookie dependency.
- Bluetooth hands-free microphone input is enabled. While recording, the screen shows the actual active input name from the audio session and updates when the route changes. Connect a headset before starting; the label confirms whether iOS selected it or the iPhone microphone. The update passed a signed device build and was installed and launched on the iPhone 12 Pro Max. The user confirmed headset input and the microphone label. The first disconnect test exposed continued recording after fallback to the iPhone microphone. The recorder now compares active input identifiers with the recording’s original input and stops/saves on a change, regardless of the route-change reason. The user confirmed the physical-device retest passed: disconnecting the headset saved and stopped the recording, with no automatic restart.
- Mono AAC/M4A recording, up to 15 minutes, with the audio background mode and microphone usage description.
- Stop/save on audio interruptions, an input device disconnect, and media-service resets. Recording does not resume without a user action.
- Local recording rows show the recording date and time, including seconds, using the device’s locale and time zone to distinguish recordings made close together.
- Persistent audio plus atomic JSON metadata. Recording ownership is written before capture. On reopening, interrupted recordings are inspected for playable audio; invalid files are retained.
- Local records are scoped to both account ID and backend origin. A different account cannot sync them.
- Library refresh failures have a separate warning that clears after a successful library fetch, including the fetch at the end of sync. A timeout does not claim the device is offline or that sync is unavailable; recording/recovery errors remain separate.
- Sync has its own inline “Saved on iPhone · Syncing…” status and does not block starting another recording. A recording saved during sync requests another queue pass; refresh and sign-out wait until sync finishes to keep the active account stable.
- With OpenAI processing allowed, sync after saving, on returning to the foreground, and via the Sync button. Failed uploads retain audio. A stable memo UUID and remote-state reconciliation prevent duplicate uploads after a lost confirmation response.
- Local audio export through the system share sheet. For synced memos without a local file, use **Original audio → Save original audio to Files**. Only this action downloads a separate, unmodified original for export. The app keeps it in memory until dismissal; copies saved to Files remain there after sign-out.

Recording is designed to continue while the screen is locked, using AVAudioSession and background audio. The user confirmed a short physical-device check: record while locked, unlock, stop, and check that the saved audio includes the locked portion. The extended lock-screen check also passed: audio near the beginning and end was present and the duration matched the recording interval. Phone-call and headset-disconnection checks passed separately. Files use protection that permits access after the first unlock. Do not promise recovery of an unfinalized AAC file after force quit, power loss, or process termination: recovery is best effort, and the source is preserved.

Sync uses foreground URLSession requests, not an OS-managed background transfer queue. If iOS suspends a transfer, retry when the app opens. Cached sign-in permits offline capture; expired sessions require sign-in again before upload. Local files remain associated with their original owner after logout.

## Validation

```sh
npm run edge:prepare
# Use the installed Xcode on Expansion; the system default may still be Command Line Tools.
export DEVELOPER_DIR=/Volumes/Expansion/applications/Xcode.app/Contents/Developer
swift run --package-path ios/ThoughtjarCore \
  --scratch-path /Volumes/Expansion/Developer/Thoughtjar/SwiftPM ThoughtjarCoreChecks
xcodegen generate --spec ios/project.yml
# Compile for Simulator (launching also requires an installed simulator runtime):
xcodebuild -project ios/Thoughtjar.xcodeproj -scheme Thoughtjar \
  -derivedDataPath /Volumes/Expansion/Developer/Thoughtjar/DerivedData \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

The standalone Swift check executable needs no XCTest/Swift Testing runtime (which is absent from this Mac’s Command Line Tools installation). Its checks cover durable metadata, account/server isolation, insecure-server rejection, and retry after a lost confirmation. Backend unit tests cover mobile authentication, browser rejection, account scoping, input validation, and revocation. The packaged workerd suite exercises native login → presign → upload → process → transcript → ranged audio → logout using synthetic providers.

Production deployment 227 passed a fresh `npm run edge:prepare` (lint, typecheck, 113 unit tests, and packaged workerd integration). At deployment, GitHub `main` matched source commit `678e10e5f7cad696cab1abaa2d08fb7af653846a`. Live checks passed for edge health, matching static assets, private API access rejection, mobile input validation, browser-header rejection, and cookie-only authentication rejection.

User-confirmed on the iPhone 12 Pro Max after deployment:

- Two-account switching passed: signing into a second verified account showed none of the original account’s recordings in **On this iPhone** or **Your library**; signing back into the original account restored its recordings (December 9, 2026).

- External session revocation passed: the website’s **Sign out** action revoked the iPhone session; refreshing required sign-in again, and the recording paused after upload survived reauthentication and synced into exactly one memo with a transcript (December 9, 2026).

- The 15-minute limit test stopped recording automatically, saved, and synced successfully (December 9, 2026). The user also exported the recording and confirmed playback near its beginning and end. Continuous playback of the entire file and whether the phone remained locked during this test were not separately confirmed.

- A recording paused after upload survived signing out everywhere and signing back into the same account, then synced into exactly one memo with a transcript (December 9, 2026).
- Local recording timestamps displayed successfully after update `5d008dd`.
- Debug pause after upload: with Airplane Mode enabled and Wi-Fi off, offline resume retained the recording; after reconnecting, sync recovered automatically without a manual Sync tap. The user confirmed the one-memo/transcript check passed (December 9, 2026). This covers the gap before confirmation, not loss of connectivity during audio transfer.
- After update `3bc1454`, a second recording could be made and saved while the first synced. Both appeared exactly once in the library with transcripts (confirmed December 9, 2026).
- Microphone permission denial displayed guidance; after permission was restored, recording, saving, and sync worked. The user reported an approximately ten-second spinner after saving. Sync previously held the global busy state through upload and processing; it now uses an inline status and allows another recording. Actual stage timings have not been measured.
- Headset microphone selection and its displayed name; after fix `f453cee`, disconnecting the headset saved and stopped the recording without automatically restarting.
- Sign-in with the existing account.
- Record, stop/save, sync, and view the transcript in the library.
- Short and extended lock-screen recording passed. For the extended check, the user confirmed the save/sync flow, both spoken portions in exported audio, and the expected duration (December 9, 2026).
- Offline recording survived closing and reopening the app while offline, then synced automatically after reconnecting. Exactly one memo appeared in the library with its transcript; no manual Sync tap was needed.
- An incoming phone call saved the audio up to the interruption. Recording stayed stopped after the call and required a manual start for a new recording.

### Physical mid-upload recovery

**Owner-accepted December 20, 2026.** Nikema confirmed this check on an iPhone 12 Pro Max running the isolated **Jar Upload Test** Debug app at `c7c9f24`.

1. Before disconnection, the phone reported **42,364 of 84,729 bytes** sent. The private Mac independently counted the same number received.
2. With Airplane Mode on and Wi-Fi off, the recording remained visible after “Failed after reaching the pause: The network connection was lost. Interruption not verified.” No one tapped **Resume upload**. The matching partial counts, not the app message alone, establish interruption during transfer.
3. After reconnection the existing recording retried automatically with the same memo ID. The Mac verified **one complete attempt, one memo, one .m4a file and one fixed synthetic transcript**. The original copied from the iPhone matched the saved file byte for byte across all 84,729 bytes.
4. The private listener was stopped and a subsequent connection was refused.

This acceptance covers only automatic recovery in Jar Upload Test. It does not verify manual Resume, live services, regular production app parity or release readiness. It does not authorize distribution or TestFlight.

### Offline QA: draft generation and saved drafts

On a Mac with Xcode 16+ (Swift 6, macOS 14+), from the repo root at the PR revision:

```sh
swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --drafts
```

Expect `Passed draft generation, retry, selection, copy and deletion checks.` The fake URL protocol uses synthetic memos and intercepts every draft request. No server, credentials, model, audio output, Simulator or device is needed. The checks cover all three formats, lost responses, a second intentional generation, refresh reconciliation, invalid replies, status errors, overlapping taps and session changes.

In memo details, **Turn into** requires a ready memo with a nonblank transcript. **Create draft** selects the saved result. **Retry draft** reuses the request UUID for that memo and format while signed in, even after leaving the screen. Pending IDs are in memory only; after relaunch, refresh saved drafts before creating another. Generation requires the [mobile draft adapter](https://github.com/prophen/voice-memo/pull/83).

### Offline QA: recording privacy

1. From the repo root, run `npx --no-install vitest run tests/ios-recording-privacy.test.ts`. These are static checks of the SwiftUI entry points, public web route and guidance, not a native build.
2. Review the sign-in card and **Account** sheet in `Thoughtjar/ThoughtjarApp.swift`. Both should show **Privacy policy** pointing to `https://thoughtjar.app/privacy` without session parameters. Compare the storage and transcription text with `src/components/privacy-policy.tsx`. Do not open the link during offline QA.
3. Compare the recorder and import hints with `AppModel.swift` (`onSaved`, `importAudio`, `sync`): save locally, then attempt automatic upload. In Account, check the offline retry label against **Sync saved recordings** and verify sign-out doesn't imply local deletion. Check `RecordingStore.swift` for retained synced copies.
4. With the sample preview included, confirm **Explore a sample memo** remains separate from the policy on sign-in and available in the unfiltered empty library. No account, microphone, upload or network access is needed for this review. Layout, VoiceOver and browser handoff require separate native verification.

### Offline QA: saved recording progress

From the repo root on a Mac, run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --recording-progress`. The check uses temporary synthetic audio and a fake transport. No account, network, microphone or Simulator is needed.

- Check **On this iPhone** counts: two waiting, then one syncing and one waiting. An interrupted upload should flag only the attempted row and suggest **Sync saved recordings** or **Export audio**.
- A lost confirmation should flag the uploaded row. Retry should reconcile the same ID without another upload, retain the bytes and remove the synced row from the counts.
- Failure hints are session-only. A fresh session shows the saved upload or processing phase until another attempt. Pending discards have separate wording.

The check exercises the labels and sync logic, not SwiftUI rendering.

### Repeatable interrupted-confirmation check (Debug only)

Enable **Pause next sync after upload** in **Sync testing · Debug build**, then record and save a short sample. Wait for **Paused after upload**. The audio and uploaded metadata are durable at this point, and the confirmation request that starts transcript processing has not been sent. Foreground auto-sync stays paused too.

Turn on Airplane Mode with Wi-Fi off, then tap **Resume sync**. Expect a network error with the recording retained. Reconnect and return to the app; foreground sync may retry automatically. If needed, tap **Sync saved recordings**. Verify exactly one memo and transcript. The toggle is one-shot and off by default; restarting the app clears the pause. These controls and the pause hook are compiled out of Release builds. This tests interruption between upload and confirmation, not a connection drop partway through uploading bytes.

### Isolated upload app (build only)

Use the **ThoughtjarUpload** project, not the regular Thoughtjar scheme, for the disposable Mac fixture. Offline verification from the repo root:

```sh
python3 ios/scripts/test_upload_plist.py
# macOS: synthetic Security.framework checks and unsigned Debug build
bash ios/scripts/check-upload-trust.sh --build
swift run --package-path ios/ThoughtjarCore -c debug ThoughtjarCoreChecks --local-upload
```

The shell check generates throwaway certificates in a temporary directory. The core check uses an in-process URL protocol. Neither requires a listener, installation, device trust changes or app launch.

For a separate local build, supply the **public CA certificate only** (single PEM or DER file outside the repo, absolute path). Never supply a key, chain or identity bundle. The example address is synthetic; replace it with the exact Mac origin. Neither input has a default.

```sh
xcodegen generate --spec ios/LocalUpload.yml
xcodebuild -project ios/ThoughtjarUpload.xcodeproj -scheme ThoughtjarUpload \
  -configuration Debug -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO \
  UPLOAD_TEST_ORIGIN=https://192.168.1.20:8443 \
  UPLOAD_TEST_CA_FILE="/absolute/path/to/public-ca.pem" build
```

- **Jar Upload Test** uses bundle ID `app.thoughtjar.uploadtest`, its own sandbox, `UploadTestRecordings` and a separate Keychain service. No credentials are bundled. Only use a disposable account and synthetic audio.
- Set the exact Mac HTTPS origin (RFC 1918 IPv4, optional port, no trailing slash). The derived plist and app validate it. API calls and the returned PUT URL must use that origin, including the same explicit port. Redirects are refused. Normal certificate and IP address checks apply; an unavailable server or untrusted certificate is a failure, not a reason to change trust or switch servers.
- Only this Debug project's derived plist contains the public CA bytes. Its API and upload session accepts only a valid TLS server chain to that authority for the configured IP and port. The server certificate needs that IP in its subject alternative names. Rebuild if the CA or address changes; do not install a trust profile.

Stop after the build and offline checks. Listener access, device installation, trust changes and the physical run require separate approval. The [owner-accepted physical run](#physical-mid-upload-recovery) is distinct from offline fixture checks.

### Interrupted audio transfer check (Debug only)

Reference procedure for a separately approved run, not a request to repeat the [accepted test](#physical-mid-upload-recovery).

1. Start online with an empty sync queue (do not delete saved recordings). Under the recorder in **Sync testing · Debug build**, leave **Pause next sync after upload** off and enable **Pause next upload partway through**. Check for **Upload pause armed**, then save a short recording.
2. Watch the sync stage above the recorder. Wait for **Paused during upload** and note the byte counts. Debug supplies at most half the signed PUT (capped at 256 KiB) and stops writing on the first positive URLSession report within that prefix. Bytes already buffered may still drain; the remainder stays withheld until **Resume upload**. Counts come from URLSession, not proof of storage receipt. An unknown total or absent callback is labeled, never inferred from local writes.
3. Turn on Airplane Mode and disable Wi-Fi. Tap **Resume upload** if still paused. Wait for a network error before reconnecting (request timeout: 180 seconds). Verify the recording stays on the phone. Reconnect, allow foreground sync or tap **Sync saved recordings**, and verify exactly one memo with complete audio and transcript.

No partial count, an already finished upload, a timeout while still online, or **Cancel test upload** is not a pass. Both debug toggles are one-shot, off by default and excluded from Release. Normal uploads and retries use the original file transfer.

If the pause does not appear, note the stage, failure and last byte report. Ordinary retries leave this evidence visible until rearming, sign-out or restart. A failure during lookup or signing precedes the audio PUT. On the iPhone 12 Pro Max at f772e81, the pause was not seen and no count survived. That build required an exact prefix callback, hid the status inside a disclosure below the library and cleared it on exit. The evidence cannot distinguish those possibilities from an earlier network failure.

Local check: `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --mid-upload` on macOS exercises the byte stream and diagnostics with simulated progress and retries a simulated network failure without running the separate confirmation interruption test. Neither this simulation nor the separate post-upload check establishes physical mid-transfer recovery.

For a **synthetic UI check only**, install the standard Debug app in a disposable Simulator and run `xcrun simctl launch --terminate-running-process booted app.thoughtjar.ios -simulateUploadPause`. The fixture opens the recorder without a client, account, recording store or microphone. It is unavailable on devices and in Release.

- Check **Upload pause armed**, tap **Simulate partial send** and check the pinned **Paused during upload** card (7 of 100).
- Tap **Resume upload**. Check the last count (25 of 100), count at pause (7 of 100) and failure after the pause. No connectivity change is needed.
- Tap **Rearm fixture**, then **Simulate failure before pause**. Check for no byte report and a failure before the pause. Relaunch without the flag to leave the fixture.

These values are injected, not measured URLSession or receiver bytes. This check does not exercise transport, storage or recovery.

## Next milestones

1. Complete remaining device checks, including session/account changes. Production deployment, basic end-to-end use, short and extended lock-screen recording, offline recovery with automatic sync, phone-call interruption handling, and headset disconnection handling are verified; simulator compilation and signed device build/install/launch also pass.
2. Pagination/search, general local-copy cleanup, automatic retry scheduling, library caching, and native account lifecycle screens. Memo playback is implemented locally with the codec/device gates below.
3. Review and refine the native jar/firefly design on device; add Pip's native voice experience in a later phase.
4. WidgetKit target with explicit privacy decisions and deep links/App Intents.
5. watchOS recorder with its own local queue and deliberate WatchConnectivity or direct-server synchronization. No Watch or widget targets are included yet; sharing the core package does not itself implement them.

## Mobile API v1

Native requests omit Origin/Sec-Fetch-Site and use `Authorization: Bearer <session token>`; browser cookies are never used for authentication here. These headers are a browser boundary, not proof of a trusted app. All protected operations still verify the provider token and account ownership through the existing services. No CORS access is granted. Responses are JSON with `Cache-Control: no-store`; failures use `{ "error": "safe message" }`.

- `POST /signup`: `{ email, password }` (8–256 characters) → `{ ok: true }`.
- `POST /send-verification`: `{ email }` → `{ ok: true }`.
- `POST /verify-email`: `{ email, code }` (six-digit string) → `{ ok: true }`, then sign in separately.
- `POST /forgot-password`: `{ email }` → `{ ok: true }` even for unknown addresses.
- `POST /delete-account` requires a verified bearer session and the current password in a JSON body. The server reauthenticates the same owner before permanently removing online data, then closes the Harakumo identity. A closure failure after the purge requires retrying Delete Account. The iPhone removes local copies for that account and server only after confirmation. Other devices retain their local copies.
- Before deletion, the iPhone saves a random request ID with the account and server. If the response is lost, it checks `POST /deletion-receipt` with the owner and request ID immediately and on subsequent foreground refreshes, even when signed out. Only a confirmed response permits cleanup. The service stores a digest of that pair for 90 days after confirmed closure. Expiration and failed lookups never authorize erasure.
- `POST /reset-password`: `{ email, code, password }` (six-digit string including leading zeros, new password 8–256 characters) → `{ ok: true }`. Return to normal sign-in; never store a session from this response.
- `POST /login`: `{ email, password }` → `{ token, user }`, verified users only.

  These six calls need no bearer token. Send credentials only in JSON bodies,
  never in URLs or logs. Signup and code requests acknowledge receipt without confirming
  account existence or delivery. Use “If eligible, check your email for a code.”
  The account service enforces expiry (400 for invalid/expired codes) and attempt
  limits (429; wait rather than retry automatically). Only login returns a session.

  Offline signup and password reset QA from the repo root with dependencies installed:
  `npm test -- tests/mobile-signup.test.ts`. The suite calls the route in memory
  with fake account and session services and blocks fetch. It checks validation,
  non-disclosure, expired codes, throttling and verified login after reset, not
  delivery, provider timing or native UI.
- `GET /session`: current verified account.
- `POST /logout`: revoke sessions everywhere.
- `GET /memos?offset=0`: `{ memos, hasMore }`, newest first, up to 50 per page.
  Optional `search` matches literal text in title, summary, tags or transcript
  (trimmed, max 200 characters). Send `from` (inclusive) and `to` (exclusive)
  together as UTC ISO 8601 timestamps ending in `Z`. Combine either filter
  with pagination; repeat the filters and advance `offset` by the number
  returned while `hasMore` is true. Reset it to zero when filters change.
- `GET /memos/timeline`: an array of `{ id, createdAt, unfinished }` for the
  signed-in account's newest 5,000 memos, ordered by creation time then ID
  descending, independent of library filters and pagination. Group the UTC
  timestamps into local weeks on device. `unfinished` means retryable
  (uploading, failed, or processing past its lease).
  The recorder shows this week's jar. Tap a library jar to apply that
  week with the applied search, or tap again to remove only the week.
  Unsubmitted search edits remain drafts.
  Counts cover all timeline entries, not just search matches. Rings mark
  unfinished memos. Last successful jars stay in memory until account reset;
  a cold offline start has no timeline. Local-only audio stays separate.

  Offline QA from the repo root: `npm test -- tests/mobile.test.ts -t timeline`
  and on macOS `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --library`.
  The synthetic transport pins Los Angeles midnight to March 9 and November 2,
  2026: Sunday belongs to the previous jar (167/169-hour weeks), Monday
  to the current one. Checks cover selecting and clearing a week with
  unsent search edits, ID coordinates, brightness, unfinished flags,
  stale responses, deletion, offline retention and account reset. No login,
  live service, audio hardware or Simulator needed. These checks don't verify
  SwiftUI layout, VoiceOver, touch selection or on-device refresh.
- `GET /memos/:id`: memo details including transcript.
- `POST /memos/:id/drafts`: send only `{ "kind": "todo", "requestId": "534356ab-e082-45b3-959f-27da4c402ca2" }` as JSON. Kinds: `todo`, `x_post`, `blog_outline`. Returns the saved action `{ id, kind, content, created_at }` from the owner's ready memo, with the lowercase request UUID as its ID. Requires the updated Worker.
  - Allocate one UUID per deliberate generation. Keep it with the account, memo and kind and resend unchanged on retry, including after a timeout. Reconcile by ID, not by appending every response. A saved action replays without another model operation. A failed provider attempt (502) still counts toward the shared daily limit (429); wait for processing on 412. Never retry a deleted draft or reuse an ID for another operation.
  - Offline QA from repo root (Node 22.13+ with dependencies installed): `npm test -- tests/mobile.test.ts -t 'mobile draft generation'`. Six checks use in-memory SQLite, synthetic sessions and a fake transform. For each kind, overlapping requests and replay at quota must yield the same single memo action; a fresh ID at quota must fail. No device, account or network needed.
- `POST /memos/:id/email`: `{ requestId, to, includeSummary }` → `{ ok: true }`. Requires the updated Worker. Retry reuses the original request and may return 429 if already reserved. Check delivery before composing a new email. Offline checks: `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --email` and `npx vitest run tests/mobile.test.ts`.
- `POST /uploads`: `{ memoId, contentType, size, durationMs }` → presigned PUT URL.
- `POST /memos/:id/confirm`: process/reconcile the uploaded memo.
- `GET /memos/:id/audio`: authenticated audio with byte-range support.
- `POST /memos/:id/discard`: discard an unfinished upload (implemented locally for #13; requires backend release).

All server credentials stay on the backend. The mobile adapter reuses tRPC procedures internally; Swift clients consume ordinary JSON rather than the tRPC wire protocol. Both Next.js and the production edge worker route to this handler.

References: [AVAudioRecorder](https://developer.apple.com/documentation/avfaudio/avaudiorecorder), [microphone permission](https://developer.apple.com/documentation/avfaudio/avaudioapplication/requestrecordpermission(completionhandler:)), [background recording](https://developer.apple.com/documentation/AVFAudio/AVAudioSession/Category-swift.struct/record), [Keychain accessibility](https://developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly).

## Issue #13 — Memo foundation (December 9, 2026)

Implemented locally: optional tags, mood, energy, pull quote, audio content type, saved-action metadata and share state; quote matching tolerates whitespace differences and scrolls to/highlights the actual passage while retaining selectable transcript text. Older payloads without the new fields still decode. Detail screens expose processing/error/uploading states, refresh every four seconds while unfinished and foregrounded, and stop polling on navigation, background or authorization loss. Retry reuses the memo UUID and existing confirmation/reconciliation semantics.

One app-wide `AVAudioPlayer` coordinator provides local and authenticated remote play/pause, seek, elapsed/duration and retry. Starting capture cancels pending playback and stops the player before microphone permission/session changes. Playback controls remain disabled through recording/finalization. Backgrounding, interruptions and output disconnection stop playback; playback never resumes automatically. Account clearing stops playback and cancels pending downloads; generation checks reject late responses. Library responses also check account/session identity before being applied.

Transport decision: download at most 15 MB through an ephemeral cookie-free session with the bearer header; refuse redirects, oversized declared lengths and oversized streamed bodies. No bearer appears in a URL. Keep only one remote audio item in memory, keyed by server, account, memo and session; clear it on sign-out/sign-in/discard. There is no persistent downloaded-audio cache, no CDN credential forwarding and no unsupported AVPlayer HTTP-header trick. First playback waits for download completion. Durable original local recordings retain their existing account/server ownership and retention behavior.

Discard uses **POST `/api/mobile/v1/memos/:id/discard`**, reusing the owner-scoped server cancellation marker and atomic unfinished-only deletion. The native app serializes discard against sync, persists a `discarding` intent before networking, and excludes that state (including stale queue snapshots) from upload/confirmation. Failed discards retain local audio and resume via foreground/manual sync after relaunch. Local removal happens only after successful remote discard and a confirming 404. If processing won the server race, the app reports that the memo remains and retains local audio outside the upload queue. This is not general ready-memo deletion.

**Deployment requirement:** the new discard adapter exists only in this source revision until a separately authorized backend release. Production deployment 227 does not expose it. Against that deployment, discard fails safely with local intent/audio retained; use it live only after the adapter release. Playback, metadata and confirmation use existing production endpoints. No push, deployment, device installation or physical acceptance is claimed for this implementation.

### Offline QA: review a saved recording

From the repository root on a Mac, run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --local-review`. This uses temporary files and a fake transport, not a microphone, audio output, sign-in or network. It checks local file selection, not decoding or audible playback.

1. Under **On this iPhone**, pending and uploaded rows use the existing player and offer **Discard unfinished thought**. Review does not delay automatic upload. Cancel leaves the recording queued as before.
2. Check that only the selected recording can be discarded. Stale selections, another account/server, interrupted capture, synced and already-discarding rows must not initiate local discard.
3. The fake connection failure must leave the audio and **Discard pending** marker on reopen. A stale upload must do nothing. Successful retry removes only that row and its file; if processing won, the file stays.
4. In Debug, a separate process pauses a synthetic upload before confirmation, fails discard offline and exits. The check reads the saved intent and audio from disk, retries via a fresh mock transport, verifies the 404 lookup and checks that stale sync cannot re-upload or confirm before or after cleanup.

This checks the core queue, not iOS startup or foreground scheduling. **Physical iPhone check still pending:** pause a disposable memo after upload, go offline, discard and force-quit. Reopen offline and verify **Discard pending**. Reconnect, tap **Resume sync** if still paused, then sync and refresh. Both lists must stay clear of that memo after another launch.

### Codec outcome and remaining compatibility work

A host AVFoundation probe used the bundled `public/thoughtjar/sample-memo.m4a` and two-second Opus WebM/Ogg derivatives generated locally with ffmpeg. AAC prepared successfully (42.921 seconds) and sought to one second. WebM initialization failed with OSStatus 1954115647. Ogg reported a two-second duration but `prepareToPlay()` returned false. The app checks preparation as well as initialization/play/decode errors and gives recovery guidance; originals are retained. This is macOS evidence, **not** verified iPhone codec support or a test of the user's existing WebM/Ogg library. Real iPhone WebM/Ogg acceptance remains open.

For complete old-web-recording parity, add a private server-produced AAC/M4A derivative for WebM/Ogg, retaining the original. Cache derivatives by owner/memo/source revision, serve them through bearer ownership checks, bound conversion resources and delete them with their source. The current edge runtime has no transcoder; this needs a separately designed conversion service/job and backend release. Until then, use a compatible browser for recordings that the native decoder rejects. This limitation must not be marked as full format compatibility.

### Validation and focused device checklist

Automated: nine Swift checks pass (the original six including the Debug pause check, plus metadata/quote, durable discard/race and private audio/auth/size checks). Discard coverage includes network failure, reopening storage, stale queued input, repeated discard, and processing winning deletion. Audio transport checks verify bearer-header delivery without query credentials/cookies, missing/expired authentication response handling and the 15 MB declared-size bound. Backend lint/typecheck and all 115 unit tests pass. Signed Debug and unsigned Release builds pass with the existing signing team and Expansion storage. Debug hooks remain excluded from Release. Packaged edge integration exercises the native adapter with synthetic providers; no production data is touched.

Focused physical checks still pending for this change:

- Local offline and remote-only AAC play/pause, scrub near both ends, end/replay, corrupt/empty audio, download failure/retry; real existing WebM/Ogg outcomes.
- Start recording during playback/download; ensure playback stops and recording still saves correctly. Disconnect output headphones and interrupt playback with a call; ensure no automatic resume.
- Sign out/switch accounts or revoke the session while remote audio loads; verify no old playback or metadata appears in the next account.
- Long transcript quote navigation, absent/nullable metadata, larger text, VoiceOver and both appearances.
- After backend release: uploading/error/processing transitions, retry after a lost response, discard with network loss/relaunch, and processing-versus-discard race with no resurrection after sync.

Previously confirmed capture/sync checks were not repeated. Appearance switching/persistence review remains pending. See the separate [physical upload result](#physical-mid-upload-recovery).

### Issue #13 deployment and installation update

On December 9, 2026, backend deployment **228** shipped source `566b3debaa9f938d2e8a80721ed9f38699ab2d0a` to `https://thoughtjar.app`, including the discard adapter. GitHub `main` matched that source at release; fresh `edge:prepare` and live health/assets/mobile authorization checks passed. This supersedes the earlier deployment-pending note above.

A fresh signed Debug build of the same source passed, installed successfully on the connected iPhone 12 Pro Max, and launched successfully through `devicectl`. This supersedes the installation-pending note above. Installation and launch are verified; the focused physical playback, quote navigation, discard, accessibility and codec checklist remains pending user testing.

### Transcript spacing fix

The quote-navigation implementation split the transcript into three SwiftUI text blocks, producing tighter spacing and forced wrapping at quote boundaries. The transcript now uses one selectable, non-scrolling native text layout with a uniform paragraph style and Dynamic Type sizing. Quote highlighting uses an attributed range; navigation uses the actual first quoted glyph's position in the enclosing scroll view, without splitting the text.

Validation: signed Debug and unsigned Release builds passed, and the updated Debug app installed on the iPhone 12 Pro Max. Automatic launch was blocked because the device was locked. Open Thoughtjar after unlocking to review the original memo, quote navigation, selection/copy and larger text. Physical visual verification remains pending. No backend change or deployment is needed.

### Web-first native design alignment

The web app is the visual reference for the iPhone app wherever practical, superseding the earlier independent native layout. Use `src/styles/globals.css` and `src/components/{memo-detail,memo-library,audio-player,recorder,login}.tsx` when changing shared screens. Keep native differences for platform interaction and capabilities, rather than inventing alternate branding or section names.

This pass replaces the separate Record/Library switch with a recorder above **Your memos**, reduces card corners to the web's 10-point shape, uses 16-point Inter body text and compact Nunito section labels, and adopts the web's sign-in copy. Memo detail follows title → date/duration/mood → tag chips → Original audio → Summary → Quote → collapsible Transcript. Quotes use the cream/yellow or purple/yellow treatment and firefly; tag chips wrap with larger text. Playback uses a compact amber play button, scrubber and elapsed/duration. Transcript text remains one selectable layout, with an underlined quote and highlighting after **Show in transcript**; navigation waits for the expanded text to be laid out.

`Fonts/inter-regular.ttf` is the weight-400 TrueType instance of the web's existing `src/app/fonts/inter-latin.woff2`, converted with fontTools; its original SIL license is bundled as `Fonts/OFL-Inter.txt`. No font is downloaded at runtime. The generated Xcode project retains signing team `NFQXSAK9D4`.

Validation: all nine Swift core checks, signed Debug and unsigned Release builds passed. The Release bundle contains Inter; debug pause hooks remain excluded. The updated Debug app installed and launched successfully on the iPhone 12 Pro Max. On-device visual review in light/dark, larger text, tag wrapping, expanded transcript selection and quote navigation remains pending. Recording, storage, sync and backend implementations are unchanged. Native feature gaps such as Pip, tools and weekly jars remain tracked separately; this design pass does not add placeholder controls for them. No backend deployment is required.

### Full-quote navigation acceptance correction

User testing confirmed that **Show in transcript** highlighted and scrolled, but left the end of the quote below the viewport. Navigation previously targeted only the first glyph. It now measures the entire quoted range, centers passages that fit within the scroll view's adjusted visible area, and clamps the offset to the content bounds. Passages taller than the viewport start at the first line with reading margin.

Signed Debug and unsigned Release builds passed. The fix installed successfully on the iPhone 12 Pro Max; automatic launch was blocked by the locked device. Retesting the same quote after unlocking remains pending. This confirms the earlier partial highlight/scroll behavior, not a completed quote-navigation acceptance check.

User-confirmed acceptance after `7c1a588`: all three requested checks passed on an iPhone-recorded memo—play/pause/resume, seeking near the end with playback jumping correctly, and **Show in transcript** opening, scrolling to and highlighting the complete quote. This supersedes the quote-retest-pending note above. Remote-only playback, failure/retry, recording/playback arbitration, playback-specific account isolation, processing/discard and real WebM/Ogg outcomes remain separate checks; they are not inferred from this confirmation.

Remote-only playback acceptance: the user tried an earlier web recording and received the unsupported-format error; a later web memo passed both play/pause/resume and seeking near the end. Authenticated remote playback and seeking are therefore user-confirmed for the later memo. The failing memo's identity and actual format have not yet been verified; do not label it WebM or Ogg from the generic decoder error alone. Existing-recording compatibility remains unresolved for #13.

### Identified legacy recording playback failure

The user identified **Building My First App with Harakumo**, November 30. A read-only metadata/storage investigation verified its MIME type as `audio/webm;codecs=opus`, mono 48 kHz, with the downloaded original matching the recorded 461,769 bytes. A full ffmpeg decode completed without errors. The original has no container duration reported by ffprobe. The host AVAudioPlayer rejects this actual WebM file with OSStatus 1954115647, matching the previously observed format limitation.

A private local AAC/M4A conversion probe produced 56.88 seconds of audio; host AVAudioPlayer prepared it successfully and sought to one second. This establishes a conversion path, not deployed/native end-to-end playback of the derivative. No production original, memo, metadata or storage object was changed. Serving compatible playback derivatives with ownership checks and source retention remains implementation work before this compatibility check can pass. Probe files are outside the repository; no private audio is committed.

### Local WebM/Opus playback repair

The November 30 failure now has a native, in-memory compatibility path. `WebMPlayback` extracts the original Opus packets and wraps them in Core Audio Format (CAF), including the decoder cookie and packet/trim table. There is no re-encoding, server conversion, new service, persistent downloaded file, or change to the stored original. This supersedes the server-derivative proposal above **for the supported WebM/Opus subset**. It does not establish universal WebM/Ogg support.

Supported input is a single mono/stereo Opus audio track with mapping family zero, zero output gain, unlaced blocks and constant packet duration. This covers the actual Chrome/MediaRecorder recording identified by the user. Unknown-size Segment/Cluster elements and files without container duration are supported. Other codecs, Ogg, channel mappings, lacing and variable-duration Opus packets still use the existing recovery error; they must not be claimed supported. Bounds are 15 MiB input and 15 minutes of decoded audio. Malformed lengths, incomplete blocks and invalid packet duration headers fail safely.

Preparation runs away from the UI thread, propagates cancellation, and reuses the existing server/account/memo/session cache key and generation checks. Sign-out, account changes and recording arbitration retain their existing cancellation and cache-clearing behavior. Only successfully prepared playback bytes enter the single-item memory cache; the backend continues to authenticate the original download. No deployment is required.

Validation: the Swift checks cover packet preservation, unknown-size consecutive clusters, malformed/truncated input, unsupported modes, size bounds, cancellation, actual Opus decoding, pre-skip/end trim, player seeking and decoded samples after seeking. The committed fixture is a generated one-second 440 Hz sine tone, with no user audio. A private local probe of the actual failing original passed the same Swift wrapper and Apple's full audio decode: 2,730,240 samples / 56.88 seconds, matching ffmpeg's decoded sample count (RMS sample difference approximately 0.000059). No private probe files are committed. Existing Swift recording/account/sync tests also pass. Qodo rules/review were unavailable because the workspace requires an active plan; local code review and checks were used.

Physical acceptance still requires replaying **Building My First App with Harakumo — November 30** on the updated iPhone app, checking audible playback and a seek near the end. Host decoding and builds do not establish this device result or close the other #13 acceptance checks.

Build/install verification for the repair: signed Debug and unsigned Release builds passed, and the Debug app installed successfully on the iPhone 12 Pro Max. The physical playback/seek retest above remains pending.

User-confirmed device acceptance after `dd2c3a3`: on retesting **Building My First App with Harakumo — November 30**, the user confirmed “yes it works now.” This supersedes the pending retest above and resolves the reported WebM/Opus playback failure on the iPhone. It does not establish support for the excluded formats or close the remaining recording/playback arbitration, playback account-isolation, and processing/discard acceptance checks for #13.

User-confirmed navigation acceptance: playing a memo and returning home stops playback. This verifies the detail screen's stop-on-exit behavior, not the start-recording arbitration itself. The latter is reachable using the inline player under **On this iPhone** on the home screen, where the Record button remains available; the earlier suggestion to start recording from memo detail was not applicable to that screen.

User-confirmed recording/playback arbitration: using the inline player under **On this iPhone**, the user confirmed that starting a new recording stops playback and that the new recording can be stopped and saved. This closes the active-playback-to-recording device check. Cancellation during an in-flight download, playback-specific account isolation, and processing/retry/discard checks remain separate; they are not inferred from this result.

### Preserve playback position across locking

Device testing found that locking/unlocking reset the memo to the beginning. Both scene-phase handlers had called `stop()`, which discarded the player and elapsed time. They now call `suspend()`: cancel pending download/conversion work, invalidate its generation, pause the loaded player, and retain its position. Pause also snapshots the player's current time immediately. Unlocking never starts playback; an explicit Play resumes the retained player. Audio interruptions and headphone disconnection use the same pause behavior. Navigation away, recording start, account clearing and media-services reset retain their existing full-stop behavior.

The physical lock/unlock retest is pending: play into the middle of a memo, lock, unlock, verify it remains paused at the same position, then press Play and verify it continues there. Swift core regression checks passed; they do not substitute for this iOS lifecycle check.

The position-preservation fix passed signed Debug and unsigned Release builds and installed successfully on the iPhone 12 Pro Max. Device acceptance remains pending as described above.

User-confirmed device acceptance after `42ae122`: locking and unlocking preserves the paused playback position, and pressing Play continues from that position. This supersedes the pending lock/unlock retest above. Other interruption routes and the remaining #13 account-isolation and processing/retry/discard checks are not inferred from this confirmation.

User-confirmed playback/account-switch acceptance: while playing a local recording from **On this iPhone**, signing out stopped the old account's audio; after signing into the other account, the previous account's recordings were not listed. This confirms the tested local-playback/account-switch path. It does not establish cancellation during an in-flight authenticated download or remote cache isolation under session revocation; processing/retry/discard checks also remain separate.

User-confirmed unfinished-discard acceptance: with **Pause next sync after upload** enabled, a disposable recording reached the paused-after-upload state. After refreshing the library, opening that unfinished memo, and confirming **Discard unfinished thought**, the memo disappeared from both **Your memos** and **On this iPhone**. This verifies the online discard adapter and local queue removal for an uploaded, unprocessed memo. Offline discard recovery, processing-versus-discard races and later reconciliation are not inferred from this check.

User-confirmed post-discard reconciliation: after resuming/running sync, the disposable memo remained absent from both **Your memos** and **On this iPhone**. The successful discard did not resurrect through the local sync queue. This completes the online discard-and-reconcile device check; offline failure/relaunch recovery remains separate.

User-confirmed retry/foreground-result acceptance: a second recording was paused after upload, then opened from the refreshed library. Tapping **Retry processing** completed successfully, and its summary and transcript appeared on the same screen without a manual refresh. This verifies retrying an uploaded, unprocessed memo and displaying the completed response. It does not separately establish the four-second polling path for processing started elsewhere, transient processing failure recovery, or offline retry behavior.

**Independent completion:** From the repository root on macOS, run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --memo-polling`. A synthetic detail endpoint changes from processing to ready during a simulated four-second wait. The check expects only authenticated GETs for the same memo, the new summary and transcript, and no further poll. It also checks completion during the wait, cancellation, sign-out and account switching.

**Pending UI check (existing QA Simulator or iPhone):** Open a synthetic processing memo, wait for its first detail GET, then change the fixture to ready outside the app. Leave the screen active and untouched. Verify the processing card disappears and Summary and Transcript appear on the next poll, with no confirmation request or further detail GET over the next two intervals. Repeat while unfinished: navigate away or background the app and verify polling stops; foregrounding the open detail should fetch immediately. Return 401 or 403 and verify sign-in replaces the detail and requests stop.

User-confirmed reconciliation after processing retry: after returning home and resuming/running sync, the retried memo remained ready and no duplicate appeared. This completes the tested uploaded-memo retry-and-reconcile flow; separate offline/failure and independently started processing-polling scenarios are not inferred.

**Temporary processing failure (two independent offline checks).** From the repo root:

- On a Mac, run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --processing-recovery`. The fake transport returns a retryable error memo after upload, then a ready memo on the second confirmation. Check for one upload, the same ID on both attempts, one local record, unchanged file bytes after each attempt and cleared queue feedback.
- Run `npx vitest run tests/mobile.test.ts -t 'temporary summary failure'`. The mobile API uses in-memory SQLite and synthetic audio and model responses. Summary generation fails once after transcription. Retrying confirmation must reuse the transcript and audio key, leave one row and return ready details with the summary.

These checks don't drive SwiftUI or contact live services. On a phone with a controlled one-time service failure, verify **Processing needs attention**, play the original audio, tap **Retry processing**, then check that the same detail shows the summary and transcript and the refreshed library has one playable memo.

User-confirmed offline-discard recovery: a disposable memo paused after upload was discarded while Airplane Mode was on and Wi-Fi off. After restoring internet, **Sync saved recordings** initially did nothing because the Debug after-upload pause was still active. Tapping **Resume sync** released that pause, retried the queued discard, and removed the memo from both lists. This verifies recovery after a network failure in the running app; force-quit/relaunch recovery is not inferred. Future instructions for this Debug scenario must use **Resume sync** before ordinary syncing can run.

## Local Talk to Pip controls (Debug only)

After regenerating the project, add `-simulatePipCall` to the Thoughtjar scheme’s Run arguments. This substitutes an isolated call screen for the normal app, including a mock home screen when minimized. No account, network, microphone, speaker, persisted preferences or backend deployment is involved. Remove the argument to resume normal use. Release ignores it.

On a device or simulator:

Select **Signed out**, **Expired**, or **Offline** before starting to simulate missing credentials, HTTP 401, or connection loss. Each should leave the call inactive with Retry. Choose **Signed in** to recover. End during Connecting and wait: the call must stay ended. The Debug screen sends a synthetic offer and the voice selected at start through the mobile client to an in-memory URLProtocol, not a server or WebRTC peer.

Run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --pip` from the repository root to check the exact request, decoded session ID and answer, stale authorization, cancellation and failed exchanges offline.

1. Start a call. Check Connecting → Listening. Choose Simulate speech → Ask about class. During the three-second lookup, choose Correct question. Only the location answer should appear, with rolling captions and a Weekend plans quote.
2. Minimize during a reply and reopen. Check that captions continue. Interrupt a second reply; no late words should appear. Failed lookup should show an error without a made-up answer; ask again to recover.
3. Mute and verify simulated speech is disabled. Change voice, go offline and retry: only the new call should use the selection. End during a lookup, restart and verify there are no stale turns.
4. Lock or leave the app mid-turn. Returning should show an ended call, even when previously minimized.

Before connecting a real transport, separately verify microphone exclusion with memo recording, audio routing, phone and headset interruptions, session revocation, timeout, and teardown on physical hardware. This simulation does not test audio ownership or background calling.

## Pip voices and Morning Rewind (#15)

Regenerate the Xcode project before building: the app bundles the web Marin and Cedar MP3 previews. The voice choice is device-local. Opening Ask Pip does not generate speech or a recap; use **Listen** or **Recap yesterday’s memos**. Replay reuses the loaded player until another item replaces it.

### Backend release requirement

Deploy the updated Worker separately before using these features against a live server. The bearer endpoints are POST `/api/mobile/v1/speech` (text and voice → MP3) and POST `/api/mobile/v1/memos/digest` (UTC start inclusive, end exclusive and device timezone → answer and sources). They reuse web model limits and the owner-scoped digest cache. No schema change or new credentials are required. A build or PR does not deploy the Worker. Use synthetic providers for QA unless real usage is approved.

Run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --pip` from the repo root for focused calendar, conversation and authenticated audio checks without an audio output device.

### Physical iPhone checks (pending)

1. In Ask Pip, check the AI disclosure and preview both voices offline. Select Cedar, force-quit and reopen; verify the selection persists.
2. Play a memo, then preview a voice, then listen to an answer. Verify only one plays, pause/resume and replay work, and changing voice stops old speech. Lose connectivity before Listen, then retry without asking again.
3. Request a recap with no processed memos yesterday, then with a processed memo. Refresh, listen in both voices, and open a citation to verify the quote belongs to yesterday’s memo. Check entries exactly at midnight and days spanning each DST transition.
4. Change time zone or cross local midnight while a recap is loading or playing. Verify stale content and speech disappear. Sign out and switch accounts; check that neither audio nor prior answers remain.
5. Dismiss during speech generation, start recording, lock/unlock and save. Check that speech never starts over the recording and the memo syncs once. Check headphone removal and interruption pause playback without auto-resuming.

## Live Talk to Pip — offline conversation contract (#16)

Run `swift run --package-path ios/ThoughtjarCore ThoughtjarCoreChecks --pip` from the repo root. No simulator, WebRTC, provider or account is needed. The checks replay web data-channel JSON and intercept the authenticated mobile Ask Pip request in memory. “When is class?” returns “Saturday.” with the Pottery memo; “Where?” uses that source ID in history and returns “Maple Street.”

`PipLiveConversation` handles one session. Feed UTF-8 events to `receive`, forward `send` data as text frames, and call `end()` on teardown. Raw transcript captions are separate from cited `call.turns`: only Ask Pip can supply an answer and its sources. Checks also cover a correction during lookup, missing transcript, offline and uncited replies, and closure during debounce or lookup. Production calling remains disabled. The local build below connects the adapter to the app.

## Signed-in Live Pip — opt-in build (#16)

This variant uses the normal account, library, recorder, bundle ID and server. **Build only** unless live usage is authorized: launching can sync saved recordings, and Start call can incur provider charges. Use the separate offline project below for QA. Do not install over an existing recording library for testing.

From `ios/`, run `bash LiveSpike/prepare.sh` and `xcodegen generate --spec LiveCall.yml`. Build the Thoughtjar scheme in Debug and Release; regenerate with plain `xcodegen generate` to restore the default WebRTC-free project. Both live configurations use the pinned M159 framework described below. Neither includes the local peer or sample service. Default enablement still needs the distribution/privacy review and physical verification below.

**Session:** Talk to Pip → Start call requests permission, sends an SDP offer and the selected voice to the bearer-authenticated mobile live route and applies its answer. No provider key is on the device. The server needs the mobile live and Ask Pip routes deployed separately. A remote audio receiver, open data channel and remote session.started are required before WebRTC can use device audio. Mute disables the sending track, not playback. Speaking is estimated from live caption activity, not a hardware meter. Interrupt stops pending lookups and silences incoming speech until new user input; failed lookups also suppress uncited output. Only backend lookups populate cited turns.

**Physical acceptance still open:** with explicit authorization and a dedicated test account, verify permission denial/retry, actual bidirectional speech, mute at the far end, corrected questions and follow-up citations, minimized browsing and playback/record exclusion. Check that End, 15-minute expiry, lock, app switch, phone interruption, route loss, network failure and observed auth revocation release the mic without restarting. Check recorder availability afterward. The permission sheet may make the scene inactive; tap Start again after granting. No provider, physical media or mid-upload recovery is verified by the offline checks.

## Try Talk to Pip inside Thoughtjar (#16)

Opt in by generating the **Debug-only** project below. It includes the existing Thoughtjar target and call screen with a separate bundle ID. The local home screen starts signed in to a synthetic account with two sample memos; it never loads the Keychain or real recordings. No launch arguments, account, backend or provider required.

```sh
cd ios
bash LiveSpike/prepare.sh  # downloads and checksum-verifies the pinned WebRTC framework
xcodegen generate --spec LocalCall.yml
open ThoughtjarLocal.xcodeproj
```

1. Run **Thoughtjar** on an iPhone Simulator. Tap **Talk to Pip → Start call**. Wait for Listening.
2. Tap **Pottery** to simulate a transcript. Expect Saturday at ten and a Pottery class citation.
3. Tap **Where?** Expect Maple Studio. Tap the second citation and check the memo; close it. Try **Choir → Where?** for Cedar Hall.
4. Tap **Minimize**, open **Choir rehearsal** in Sample memos, then **Close memo → Reopen Pip**. The same cited turns should still be there.
5. **End** and **Done** both end the call. Try minimizing again during a new conversation, then go Home and return. Expect **Talk to Pip**, not **Reopen Pip**. Start a new call and check that it has no history.

The two local peers exchange actual SDP through an in-process mobile session fixture. Buttons send synthetic transcript and delegation events over the data channel. The Ask Pip fixture selects a sample by keyword or the previous source ID; the peer echoes commentary as text, never speech. The sender track follows mute, but WebRTC device audio stays disabled. The shared recording lease is real, but the test does not open the microphone. The normal project has no WebRTC dependency or local service. Use the normal project to return to the regular app.

From `ios/`, substitute an installed Simulator if needed:

```sh
xcodebuild test -project ThoughtjarLocal.xcodeproj -scheme Thoughtjar -destination 'platform=iOS Simulator,name=iPhone 17,OS=26.5' -parallel-testing-enabled NO
swift run --package-path ThoughtjarCore ThoughtjarCoreChecks --pip
swift run --package-path ThoughtjarCore ThoughtjarCoreChecks --microphone
```

**Connection and session checks:** the 30-second deadline runs from Start call through the first Listening event. Timeout releases the microphone lease and waits for a new Start call. Sign-out, changing account or token, or a 401/403 from setup, refresh or lookup ends the call and clears pending answers, captions and citations. After expiry, use **Sign in to sample account** and start explicitly. No automatic retry or session polling.

**Injected checks, not device evidence:** append `-only-testing:LocalLifecycleTests` to the Xcode command for local peer tests only. The tests check permission denial, sender and receiver gates, timeout teardown and stale events without enabling device audio. They shorten the deadline to two seconds against a stalled offer, revoke a session during setup or lookup, and retry after switching accounts. They also post private audio notifications and pass scene phases directly. Memo ownership uses the recorder's coordinator with an empty start closure, not an audio file. Pip only releases its own lease; the recorder still handles genuine interruptions and input loss independently.

**Delayed events:** iOS supplies a route-change reason and may supply the previous route, not a creation timestamp or Pip call ID. Pip samples current outputs at delivery. A callback received during call A but queued until B is ignored. An event first posted during B cannot be attributed to A: if only headset outputs remain, a device switch keeps B open; an apparent loss with no confirmed headset replacement can end B. This favors privacy over continuing on speaker.

**Physical iPhone checklist (not run):** use the local Debug project above, audio off, with a fresh call for each case.

1. While checking Pottery, receive a phone call. Return to Thoughtjar: expect Call ended, no stale answer or automatic restart.
2. Switch Bluetooth to wired during a minimized call; expect it to stay open if the new headset is already routed. Disconnect to the phone; expect teardown, not a speaker fallback. Reconnect: only Start call may restart.
3. Switch apps, then separately lock/unlock during setup or listening. Expect the call and any open citation to close. Confirm no mic prompt or indicator and a fresh explicit start works.

An inactive audio session may receive no audio notifications. Mark absent events unverified; scene exit alone does not prove audio handling. Actual capture, output routing and recording handoff require a separate hardware test before enabling calls.

## Live Talk to Pip — local transport experiment (#16)

Run these **separate projects**, not Thoughtjar. PeerDemo has only a Debug configuration. From the repo root:

```sh
cd ios/LiveSpike
./prepare.sh
xcodebuild test -project PeerDemo.xcodeproj -scheme PeerDemo -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.5' -parallel-testing-enabled NO
xcodebuild test -project LiveSpike.xcodeproj -scheme LiveSpike -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.5'
xcodebuild build-for-testing -project LiveSpike.xcodeproj -scheme LiveSpike -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO
```

Substitute an installed Simulator if needed. Preparation downloads the pinned binary once and verifies the [publisher's checksum](https://github.com/stasel/WebRTC/blob/159.0.0/Package.swift). The test uses no account, provider, microphone, STUN or TURN service. Two peers gather host ICE candidates and exchange SDP in memory using the web offer and answer shapes. They negotiate disabled audio tracks and exchange synthetic JSON session, lookup and caption events over oai-events, then close. The receiving delegate delivers text packets to PipCall on the main thread, scoped to the local session and turn. The test waits for actual delivery of stale packets after interruption, hangup and restart. No SDP is logged by the test.

**Offline screen check:** After preparation, run the PeerDemo scheme in PeerDemo.xcodeproj on an iPhone Simulator. Start call → Listening → Ask about class. Interrupt Pip during “Your class”; the caption should stop advancing and Listening should return. Wait five seconds, then ask again and let the whole sentence arrive. End during another reply. Expect Call ended, no captions, and an empty screen on restart. Leaving the app should also end the call.

The question is a local button press; the answering peer sends a fixed sample, not a memo search. Interrupt is local: the sender can continue, so late words exercise the receiver’s state guards. This does not use the mobile session endpoint, live provider event formats or device audio.

**Decision:** keep [stasel/WebRTC M159](https://github.com/stasel/WebRTC/releases/tag/159.0.0) as a candidate only. This upstream milestone build provides native peer connections, data channels and manual audio gating. The download is 46,324,141 bytes across platforms; the arm64 iOS framework executable is 12,507,624 bytes (5,782,457 gzip, not an App Store size estimate). The normal Thoughtjar project links none of it. Before shipping, review upstream updates, redistribution notices and privacy requirements, and measure the thinned app.

**Result:** Xcode 26.6 signed Debug XCTest passed on iPhone 17 Pro Simulator (iOS 26.5); unsigned iOS Release test bundle built. Physical iPhone not tested. With a development team selected, repeat the test on device, confirm no microphone indicator or permission prompt, and repeat after teardown. This does not prove audio, provider interoperability or call UI. Before enabling calls, verify recording exclusion, interruption/route/lock teardown and microphone release on device. A separate mobile bearer endpoint and backend release are required; do not use browser authentication or put provider credentials in the app.

### Offline synced audio export (Debug Simulator only)

Generate the normal Thoughtjar project and install its Debug build on the selected Simulator. From the repository root, with `UDID` set to that Simulator:

```sh
tone=ios/ThoughtjarCore/Tests/ThoughtjarCoreTests/Fixtures/tone.webm
SIMCTL_CHILD_THOUGHTJAR_EXPORT_WEBM="$(base64 < "$tone" | tr -d '\n')" \
  xcrun simctl launch --terminate-running-process "$UDID" app.thoughtjar.ios -offlineAudioExport
```

Expect **Offline export tone** in the real memo detail screen. The fixture skips Keychain and local storage, intercepts only this session’s requests, and fails unmatched requests locally. Tap **Save original audio to Files** and save to **On My iPhone**. Compare the saved WebM with `cmp "$tone" "$saved"` on the Mac (3,077 bytes, SHA-256 `5782d1607f1bc37cd7724aa9b8215f72bdba397d375b9a4c5ed414d85ab8f708`). Launch without the argument to return to normal behavior.

### Account deletion release checks

Apply migration 013 and verify the [periodic cleanup callback](../docs/STORY-OPERATIONS.md) before shipping the iPhone build. Keep the callback running even with story creation disabled. Check that the auth pool accepts password-confirmed deletion with the deployed credential. Failed object deletes stay queued and retry after five minutes. A second pass after one hour removes late uploads. The temporary account write barrier expires on the first maintenance pass after 24 hours.

Use a disposable account on a test deployment. Verify cancel and wrong password preserve local and online recordings. Confirm deletion with one unsynced recording and one shared memo. Check sign-out, revoked sessions, inaccessible links, local removal after relaunch, isolation of a second account, and that the audio and story cleanup queues drain.
