"use client";
import { useEffect, useRef } from "react";
import { Link } from "~/components/navigation";
import { api } from "~/trpc/react";
import { digestDay } from "~/lib/digest-day";
import { useSpeech } from "~/components/use-speech";
import { usePipVoice } from "~/components/pip/pip-provider";
import type { Answer } from "~/server/services/assistant";

export function SpokenAnswer({
  result,
  disabled = false,
}: {
  result: Answer;
  disabled?: boolean;
}) {
  const { audio, busy, error, speak, failed } = useSpeech(
    result.answer,
    usePipVoice(),
  );
  return (
    <div className="assistant-answer">
      <p className="transcript-text">{result.answer}</p>
      {!!result.sources.length && (
        <details>
          <summary>
            From {result.sources.length}{" "}
            {result.sources.length === 1 ? "memo" : "memos"}
          </summary>
          <ul className="source-list">
            {result.sources.map((source) => (
              <li key={source.id}>
                <Link href={`/memos/${source.id}`}>{source.title}</Link>
                <span className="note">
                  {new Date(source.createdAt).toLocaleDateString()}
                </span>
                <blockquote>“{source.quote}”</blockquote>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!audio && (
        <button
          className="btn"
          disabled={busy || disabled}
          onClick={() => void speak()}
        >
          {busy ? "Preparing audio…" : "Listen"}
        </button>
      )}
      {audio && (
        <audio
          key={audio}
          controls
          preload="metadata"
          src={audio}
          aria-label="Spoken answer"
          onError={failed}
        />
      )}
      <p className="note">AI-generated voice · based on your memos</p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </div>
  );
}

/** The morning recap. Asking questions moved to Pip (the chat sheet). */
export function MorningRewind() {
  // A new voice re-mounts the answer, so Listen speaks in that voice.
  const voice = usePipVoice();
  const lastDay = useRef("");
  const digest = api.memos.digest.useMutation();
  const { mutate: getDigest } = digest;
  useEffect(() => {
    function refresh() {
      const input = digestDay();
      if (lastDay.current === input.end) return;
      lastDay.current = input.end;
      getDigest(input);
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [getDigest]);
  return (
    <section className="panel side" aria-labelledby="digest-heading">
      <h2 id="digest-heading">Your morning rewind</h2>
      <p className="note">
        Yesterday’s thoughts (Pacific time), plus possible loose threads.
      </p>
      {digest.isPending && <p role="status">Putting your recap together…</p>}
      {digest.data && (
        <SpokenAnswer
          key={`${digest.submittedAt}-${voice}`}
          result={digest.data}
        />
      )}
      {digest.error && (
        <p role="alert" className="error-text">
          {digest.error.message}
        </p>
      )}
      <button
        className="link-btn"
        disabled={digest.isPending}
        onClick={() => getDigest(digestDay())}
      >
        Refresh recap
      </button>
    </section>
  );
}
