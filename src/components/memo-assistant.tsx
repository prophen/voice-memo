"use client";
import { useEffect, useRef, useState } from "react";
import { Link } from "~/components/navigation";
import { api } from "~/trpc/react";
import { digestDay } from "~/lib/digest-day";
import { TalkButton } from "~/components/talk-button";
import type { ConversationTurn } from "~/lib/conversation";
import type { Answer } from "~/server/services/assistant";

export function SpokenAnswer({ result, disabled = false }: { result: Answer; disabled?: boolean }) {
  const [audio, setAudio] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const objectUrl = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      abort.current?.abort();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );
  async function speak() {
    setBusy(true);
    setError("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await fetch("/api/voice", {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-memo": "1" },
        body: JSON.stringify({ text: result.answer }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(120000),
        ]),
      });
      if (!response.ok) throw new Error(await response.text());
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      // Mount a fresh, paused player. Async generation outlives Safari's user
      // activation, so attempting play here can leave misleading native controls.
      setAudio(url);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof Error
            ? e.message
            : "Could not generate audio. Try again.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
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
        <button className="btn" disabled={busy || disabled} onClick={() => void speak()}>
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
          onError={() => {
            setAudio(null);
            setError("Audio playback failed. Try Listen again.");
          }}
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

export function MemoAssistant() {
  const [question, setQuestion] = useState("");
  const [talkBusy, setTalkBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [answerVersion, setAnswerVersion] = useState(0);
  const history = useRef<ConversationTurn[]>([]);
  const lastDay = useRef("");
  const utils = api.useUtils();
  const ask = api.memos.ask.useMutation();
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
  function acceptAnswer(text: string, result: Answer) {
    history.current = [...history.current, { question: text, answer: result.answer }].slice(-6);
    setQuestion(text);
    setAnswer(result);
    setAnswerVersion((value) => value + 1);
  }
  const busy = talkBusy || ask.isPending;
  return (
    <div className="assistant-grid">
      <section className="panel side" aria-labelledby="ask-heading">
        <h2 id="ask-heading" tabIndex={-1}>Ask your memos</h2>
        <p className="note">Answers draw on excerpts from your most recent processed memos.</p>
        <TalkButton
          disabled={ask.isPending}
          onBusy={(value) => { setTalkBusy(value); if (value) setAnswerVersion((version) => version + 1); }}
          ask={(text, signal) => utils.client.memos.ask.mutate({
            question: text,
            history: history.current,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }, { signal })}
          onAnswer={acceptAnswer}
        />
        <form className="assistant-form" onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          ask.mutate({ question, history: history.current, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, {
            onSuccess: (result, input) => acceptAnswer(input.question, result),
          });
        }}>
          <label htmlFor="memo-question">Or type a question</label>
          <textarea id="memo-question" rows={2} value={question} maxLength={2000} required
            disabled={busy} placeholder="What did I say about the demo last week?"
            onChange={(event) => setQuestion(event.target.value)} />
          <button className="btn" disabled={!question.trim() || busy}>{ask.isPending ? "Searching your memos…" : "Ask"}</button>
        </form>
        {ask.error && <p role="alert" className="error-text">{ask.error.message}</p>}
        {answer && <>
          <SpokenAnswer key={answerVersion} result={answer} disabled={busy} />
          <div className="conversation-footer">
            <p className="note">Live follow-ups stay in your current call. Typed questions retain the last six memo lookups.</p>
            <button type="button" className="link-btn" disabled={busy} onClick={() => {
              history.current = []; setAnswer(null); setQuestion(""); ask.reset();
            }}>New conversation</button>
          </div>
        </>}
      </section>
      <section className="panel side" aria-labelledby="digest-heading">
        <h2 id="digest-heading">Your morning rewind</h2>
        <p className="note">Yesterday’s thoughts (Pacific time), plus possible loose threads.</p>
        {digest.isPending && <p role="status">Putting your recap together…</p>}
        {digest.data && <SpokenAnswer key={digest.submittedAt} result={digest.data} />}
        {digest.error && <p role="alert" className="error-text">{digest.error.message}</p>}
        <button className="link-btn" disabled={digest.isPending} onClick={() => getDigest(digestDay())}>Refresh recap</button>
      </section>
    </div>
  );
}
