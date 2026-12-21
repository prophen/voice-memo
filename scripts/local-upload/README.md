# Private Mac upload fixture

This standalone Node service implements only the mobile v1 login/session/logout,
upload grant, memo list/detail, confirmation and audio routes. It never starts
Next.js, loads project environment files, redirects or calls external services.
Use synthetic audio and **only** the isolated Debug app. No production account,
storage, transcription or Live Pip is involved. The fixed text does not describe
the recording.

## Offline check (no listener)

From the repository root with Node 22.13+ (22 LTS) or Node 24 LTS:

```sh
node --test scripts/local-upload/backend.test.mjs
```

Tests call the handler directly with synthetic bytes and remove only the
directories they create. They check the returned PUT origin and simulate an
interrupted stream. They do not test TLS, URLSession or a physical interruption.

## Later, only after explicit permission to listen

Get separate approval for any device installation, trust change and physical
run. Use private Wi-Fi, no forwarding or tunnel. Choose the Mac's RFC 1918
IPv4 address and an unused port. The origin must match the isolated app exactly
(no trailing slash, omit default port 443). Supply a local PEM certificate
chain with that IP in the subject alternative names and its matching PEM key,
outside the checkout. Keep normal trust validation enabled. Stop if the device
does not trust the certificate or the configured destination is unavailable.

Example for macOS zsh, replacing the origin and paths first:

```zsh
(
  read -rs 'LOCAL_UPLOAD_PASSWORD?Disposable passphrase (16+ characters): ' || exit 1
  export LOCAL_UPLOAD_PASSWORD
  node scripts/local-upload/serve.mjs --listen-private \
    https://192.168.1.20:8443 /private/path/chain.pem /private/path/key.pem
)
```

Sign in as `upload@example.invalid` with that throwaway passphrase. The single
session uses a memory-only bearer token; PUT uses a single-use URL on the same
origin without a bearer. Do not share those values. Each launch creates a new
private temporary directory and SQLite database. Keep the process running for
the whole retry. A restart is a new run.

## Evidence during an authorized run

Set `RUN` to the exact directory printed at launch. In a second terminal,
capture this snapshot **while paused** and again after failure and recovery:

```sh
sqlite3 -readonly -header "$RUN/run.sqlite" \
  'SELECT datetime("now") AS observedUTC, * FROM attempts ORDER BY rowid;
   SELECT id, size, digest, transcript FROM memos;'
```

Match the memo UUID and both phone and Mac counts: each must be strictly
between zero and the total while paused. The Mac count is body bytes read,
not bytes the phone reports sending. Missing partial evidence or a first
attempt that finishes is inconclusive. Failed transfers leave counts but
not usable audio. Follow the [device procedure](../../ios/README.md#interrupted-audio-transfer-check-debug-only)
for offline failure and retention. After reconnecting and retrying the same
UUID, require one memo, one complete transfer and one transcript
(`Synthetic audio for the local upload check.`). Compare the original synthetic
file byte-for-byte with `$RUN/<uuid>.m4a` using `cmp`; the stored digest is
SHA-256. Without a matching source, do not claim byte equality.

Stop with Ctrl-C. Preserve approved evidence before temporary storage expires;
remove only this run's disposable resources within the agreed cleanup scope.
Nikema [accepted physical mid-upload recovery](../../ios/README.md#physical-mid-upload-recovery) on December 20, 2026. This does not authorize another run or a release.
