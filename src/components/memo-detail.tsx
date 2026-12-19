"use client";
import { StoryVideo } from "./story-video";
import { useQueryClient } from "@tanstack/react-query";
import { forgetDeletedMemo } from "~/trpc/deleted-memo";
import { useEffect, useState, useRef } from "react";
import { Link } from "~/components/navigation";
import { useRouter } from "~/components/navigation";
import { MemoTools } from "./memo-tools";
import { ChevronDown } from "lucide-react";
import { Firefly } from "./mascot";
import { AudioPlayer } from "./audio-player";
import { api } from "~/trpc/react";
import { actionLabels, durationLabel, type ActionKind } from "~/lib/memo";
export function MemoDetail({ id }: { id: string }) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();
  const [recipient, setRecipient] = useState("");
  const [includeSummary, setIncludeSummary] = useState(true);
  const emailRequest = useRef<string | null>(null);
  const email = api.memos.email.useMutation();
  const router = useRouter();
  const draftRequests = useRef<Partial<Record<ActionKind, string>>>({});
  const discard = api.memos.discardUpload.useMutation({
    onSuccess: async () => {
      await forgetDeletedMemo(queryClient, id);
      router.replace("/");
    },
  });
  const memo = api.memos.byId.useQuery(
    { id },
    {
      retry: false,
      refetchOnWindowFocus: false,
      refetchInterval: (query) =>
        query.state.data?.status === "processing" && !query.state.data.canRetry
          ? 5000
          : false,
      refetchIntervalInBackground: false,
    },
  );
  const retry = api.memos.confirmUpload.useMutation({
    onSuccess: async () => {
      await utils.memos.byId.invalidate({ id });
      await utils.memos.list.invalidate();
    },
  });
  const [draftToDelete, setDraftToDelete] = useState<string | null>(null);
  const deleteDraft = api.memos.deleteDraft.useMutation({
    onSuccess: async () => {
      setSelected(null);
      setDraftToDelete(null);
      await utils.memos.byId.invalidate({ id });
    },
  });
  const generate = api.memos.turnInto.useMutation({
    onSuccess: async (value, variables) => {
      if (draftRequests.current[variables.kind] === variables.requestId)
        delete draftRequests.current[variables.kind];
      setSelected(value.id);
      await utils.memos.byId.invalidate({ id });
    },
  });
  const playback = api.memos.playbackUrl.useQuery(
    { id },
    {
      enabled: !!memo.data && memo.data.status !== "uploading",
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 50 * 60_000,
    },
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [playbackAttempt, setPlaybackAttempt] = useState(0);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const data = memo.data;
  const unauthorized = [
    memo.error,
    retry.error,
    generate.error,
    playback.error,
    discard.error,
  ].some((error) => error?.data?.code === "UNAUTHORIZED");
  const action =
    data?.actions.find((a) => a.id === selected) ?? data?.actions[0];
  async function copy() {
    try {
      await navigator.clipboard.writeText(action?.content ?? "");
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }
  async function refreshAudio() {
    setPlaybackFailed(false);
    try {
      const result = await playback.refetch();
      if (result.error) setPlaybackFailed(true);
      else setPlaybackAttempt((attempt) => attempt + 1);
    } catch {
      setPlaybackFailed(true);
    }
  }
  const audioUrl = playback.data?.url ?? null;
  const playbackKey = `${id}:${audioUrl}:${playbackAttempt}`;
  const [measured, setMeasured] = useState<{
    key: string;
    durationMs: number;
  } | null>(null);
  const transcriptDetails = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (
      data?.transcript &&
      window.location.hash === "#quote" &&
      transcriptDetails.current
    ) {
      transcriptDetails.current.open = true;
      document.getElementById("quote")?.scrollIntoView();
    }
  }, [data?.transcript]);
  const quoteAt =
    data?.transcript && data.pullQuote
      ? data.transcript.indexOf(data.pullQuote)
      : -1;
  return (
    <main id="main" className="wrap page memo-detail">
      <Link href="/" className="back">
        ← All memos
      </Link>
      {memo.isLoading ? (
        <p className="note" role="status">
          Loading memo…
        </p>
      ) : unauthorized ? (
        <div className="simple">
          <p>Your session has expired. Unlock to continue.</p>
          <Link className="btn primary" href="/login">
            Unlock
          </Link>
        </div>
      ) : !data ? (
        <div className="simple">
          <p role="alert">{memo.error?.message ?? "Memo not found."}</p>
          <button className="btn" onClick={() => void memo.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <header className="detail-head">
            <h1>
              {data.title ??
                (data.status === "error"
                  ? "Processing failed"
                  : data.status === "uploading"
                    ? "Upload not confirmed"
                    : "Processing…")}
            </h1>
            <p className="meta mono">
              <time dateTime={data.createdAt}>
                {new Date(data.createdAt).toLocaleString("en-US", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              {" · "}
              <span className="sr-only">Length </span>
              {durationLabel(
                measured?.key === playbackKey
                  ? measured.durationMs
                  : data.durationMs,
              )}
              {data.mood && (
                <>
                  {" "}
                  · {data.mood} · {data.energy} energy
                </>
              )}
            </p>
            {data.tags.length > 0 && (
              <ul className="tags" aria-label="Tags">
                {data.tags.map((tag, index) => (
                  <li className="chip" key={index}>
                    {tag}
                  </li>
                ))}
              </ul>
            )}
          </header>
          <section className="panel player" aria-labelledby="audio-heading">
            <h2 id="audio-heading" className="label">
              Original audio
            </h2>
            {audioUrl && (
              <AudioPlayer
                key={playbackKey}
                src={audioUrl}
                contentType={data.audioContentType}
                durationMs={data.durationMs}
                label="Original audio"
                onDurationChange={(durationMs) =>
                  setMeasured({ key: playbackKey, durationMs })
                }
                onError={() => setPlaybackFailed(true)}
              />
            )}
            {playback.isFetching && (
              <p className="note" role="status">
                Loading audio…
              </p>
            )}
            {(playbackFailed ||
              playback.error ||
              (!audioUrl && !playback.isFetching)) && (
              <div className="player-foot">
                <button
                  className="link-btn"
                  disabled={playback.isFetching}
                  onClick={refreshAudio}
                >
                  {playback.isFetching
                    ? "Refreshing link…"
                    : "Refresh audio link"}
                </button>
                {(playbackFailed ||
                  playback.error ||
                  (!audioUrl && !playback.isFetching)) && (
                  <p className="note" role="status">
                    {playback.error?.message ??
                      "Audio could not load. Retry with Refresh audio link. If it still fails, the original upload may be incomplete."}
                  </p>
                )}
              </div>
            )}
          </section>
          {data.status === "ready" && data.durationMs > 0 && (
            <StoryVideo
              memoId={id}
              audioUrl={audioUrl}
              durationMs={data.durationMs}
            />
          )}
          {data.status !== "ready" && (
            <section className="processing" aria-live="polite">
              <h2>
                {data.status === "error"
                  ? "Processing failed"
                  : data.status === "uploading"
                    ? "Upload not confirmed"
                    : "Processing"}
              </h2>
              <p>
                {data.error ??
                  (data.canRetry
                    ? "The previous request was interrupted. Retry to finish this memo."
                    : "Transcribing and summarizing. You can leave this page; it updates when done.")}
              </p>
              {data.status === "uploading" && (
                <p className="note">
                  Retry only if the upload finished. If the recording is still
                  open on the home page, save it there.
                </p>
              )}
              {(data.canRetry || retry.isPending) && (
                <button
                  className="btn"
                  disabled={retry.isPending || discard.isPending}
                  onClick={() => retry.mutate({ memoId: id })}
                >
                  {retry.isPending ? "Processing…" : "Retry processing"}
                </button>
              )}
              {(data.status === "uploading" ||
                (data.status === "error" && !data.transcript)) && (
                <button
                  className="link-btn"
                  disabled={discard.isPending || retry.isPending}
                  onClick={() => discard.mutate({ id })}
                >
                  {discard.isPending
                    ? "Discarding…"
                    : "Discard unfinished memo"}
                </button>
              )}
              {discard.error && (
                <p className="error-text" role="alert">
                  {discard.error.message}
                </p>
              )}
              {retry.error && (
                <p className="error-text" role="alert">
                  {retry.error.message}
                </p>
              )}
            </section>
          )}
          {(data.transcript ?? data.summary) && (
            <>
              {data.summary && (
                <section
                  className="panel detail-section summary-section"
                  aria-labelledby="sum-heading"
                >
                  <h2 id="sum-heading" className="label">
                    Summary
                  </h2>
                  <p>{data.summary}</p>
                </section>
              )}
              {data.pullQuote && (
                <section
                  className="quote detail-section"
                  aria-labelledby="quote-heading"
                >
                  <Firefly size={40} />
                  <h2 id="quote-heading" className="label">
                    Quote
                  </h2>
                  <blockquote>“{data.pullQuote}”</blockquote>
                  {quoteAt >= 0 && (
                    <a
                      className="link-btn"
                      href="#quote"
                      onClick={() => {
                        if (transcriptDetails.current)
                          transcriptDetails.current.open = true;
                      }}
                    >
                      Show in transcript
                    </a>
                  )}
                </section>
              )}
              {data.status === "ready" && (
                <section
                  className="panel detail-section"
                  aria-labelledby="turn-heading"
                >
                  <h2 id="turn-heading" className="label">
                    Turn into
                  </h2>
                  <div className="turn-buttons">
                    {(["todo", "x_post", "blog_outline"] as const).map(
                      (kind) => (
                        <button
                          key={kind}
                          className={
                            action?.kind === kind
                              ? "btn primary"
                              : "btn turn-option"
                          }
                          disabled={generate.isPending}
                          onClick={() => {
                            setCopied(false);
                            generate.mutate({
                              id,
                              kind,
                              requestId: (draftRequests.current[kind] ??=
                                crypto.randomUUID()),
                            });
                          }}
                        >
                          {generate.isPending &&
                          generate.variables?.kind === kind
                            ? "Writing…"
                            : shortLabels[kind]}
                        </button>
                      ),
                    )}
                  </div>
                  <p className="sr-only" aria-live="polite">
                    {generate.isPending ? "Writing draft…" : ""}
                  </p>
                  {generate.error && (
                    <p role="alert" className="error-text">
                      {generate.error.message}
                    </p>
                  )}
                  {data.actions.length > 0 && (
                    <div className="drafts">
                      <label>
                        Saved drafts
                        <select
                          value={action?.id ?? ""}
                          onChange={(event) => {
                            setSelected(event.target.value);
                            setCopied(false);
                          }}
                        >
                          {data.actions.map((a) => (
                            <option key={a.id} value={a.id}>
                              {actionLabels[a.kind]} ·{" "}
                              {new Date(a.created_at).toLocaleString()}
                            </option>
                          ))}
                        </select>
                      </label>
                      <pre tabIndex={0} role="region" aria-label="Draft text">
                        {action?.content}
                      </pre>
                      <button className="link-btn" onClick={copy}>
                        {copied ? "Copied" : "Copy draft"}
                      </button>
                      {action &&
                        (draftToDelete === action.id ? (
                          <div className="turn-buttons">
                            <span>Delete this saved draft?</span>
                            <button
                              className="link-btn danger"
                              disabled={deleteDraft.isPending}
                              onClick={() =>
                                deleteDraft.mutate({ id, draftId: action.id })
                              }
                            >
                              Confirm delete
                            </button>
                            <button
                              className="link-btn"
                              onClick={() => setDraftToDelete(null)}
                            >
                              Keep draft
                            </button>
                          </div>
                        ) : (
                          <button
                            className="link-btn danger"
                            onClick={() => setDraftToDelete(action.id)}
                          >
                            Delete draft
                          </button>
                        ))}
                      {deleteDraft.error && (
                        <p role="alert" className="error-text">
                          {deleteDraft.error.message}
                        </p>
                      )}
                      <p className="sr-only" aria-live="polite">
                        {copied ? "Draft copied to clipboard." : ""}
                      </p>
                      {copyError && (
                        <p role="status" className="note">
                          Could not copy automatically. Select the draft text to
                          copy it.
                        </p>
                      )}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
          {data.transcript && (
            <details ref={transcriptDetails} className="panel transcript">
              <summary>
                Transcript <ChevronDown size={17} aria-hidden="true" />
              </summary>
              <p className="transcript-text">
                {quoteAt >= 0 && data.pullQuote ? (
                  <>
                    {data.transcript.slice(0, quoteAt)}
                    <mark id="quote">{data.pullQuote}</mark>
                    {data.transcript.slice(quoteAt + data.pullQuote.length)}
                  </>
                ) : (
                  data.transcript
                )}
              </p>
            </details>
          )}
          <MemoTools
            id={id}
            ready={data.status === "ready"}
            shareToken={data.shareToken}
          >
            {data.transcript && (
              <details className="email-disclosure">
                <summary className="label">Email this memo</summary>
                <p className="note">
                  Sends the transcript as email text. Audio stays private and is
                  not attached.
                </p>
                <form
                  className="login-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    emailRequest.current ??= crypto.randomUUID();
                    email.mutate({
                      id,
                      requestId: emailRequest.current,
                      to: recipient,
                      includeSummary,
                    });
                  }}
                >
                  <label htmlFor="recipient">Recipient email</label>
                  <input
                    id="recipient"
                    type="email"
                    required
                    maxLength={254}
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    disabled={!email.isIdle}
                  />
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={includeSummary}
                      onChange={(e) => setIncludeSummary(e.target.checked)}
                      disabled={!email.isIdle}
                    />
                    Include summary
                  </label>
                  <button className="btn" disabled={!email.isIdle}>
                    {email.isPending ? "Sending…" : "Send transcript"}
                  </button>
                  {email.isSuccess && <p role="status">Email sent.</p>}
                  {email.error && (
                    <p role="alert" className="error-text">
                      {email.error.message}
                    </p>
                  )}
                  {(email.isSuccess || email.isError) && (
                    <button
                      className="link-btn"
                      type="button"
                      onClick={() => {
                        emailRequest.current = null;
                        email.reset();
                      }}
                    >
                      Start a new email
                    </button>
                  )}
                </form>
              </details>
            )}
          </MemoTools>
        </>
      )}
    </main>
  );
}

const shortLabels: Record<ActionKind, string> = {
  todo: "To-do list",
  x_post: "Post for X",
  blog_outline: "Blog outline",
};
