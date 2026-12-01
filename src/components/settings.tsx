"use client";
import { api } from "~/trpc/react";
import { Link } from "./navigation";
import { usePip } from "./pip/pip-provider";
import { liveVoices } from "~/lib/live";

export function Settings() {
  const me = api.auth.me.useQuery();
  const pip = usePip();
  return (
    <main id="main" className="wrap page">
      <Link href="/">← Your memos</Link>
      <h1>Settings &amp; account</h1>
      <section className="panel detail-section">
        <h2>Account</h2>
        {me.isLoading && <p role="status">Loading account…</p>}
        {me.error && <p role="alert">{me.error.message}</p>}
        {me.data && (
          <>
            <p>{me.data.email}</p>
            <p className="note">
              {me.data.verified ? "Email verified" : "Email not verified"}
            </p>
          </>
        )}
        <p className="note">Use Sign out above to sign out on all devices.</p>
      </section>
      <section className="panel detail-section">
        <h2>Pip’s voice</h2>
        <p className="note">
          Saved for this browser. Applies to Pip and spoken recaps.
        </p>
        {liveVoices.map((voice) => (
          <button
            key={voice}
            className="btn"
            aria-pressed={pip.voice === voice}
            onClick={() => pip.setVoice(voice)}
          >
            {voice === "marin" ? "Marin" : "Cedar"}
          </button>
        ))}
      </section>
      <section className="panel detail-section">
        <h2>Recording &amp; uploads</h2>
        <p>
          Record a memo or upload MP3, M4A, WAV, Ogg, or WebM audio from your
          library. Up to 15 minutes and 15 MB per file.
        </p>
        <p className="note">
          Morning rewind uses your device’s timezone and the previous calendar
          day.
        </p>
      </section>
    </main>
  );
}
