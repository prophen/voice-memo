"use client";
import { useQueryClient } from "@tanstack/react-query";
import { forgetDeletedMemo } from "~/trpc/deleted-memo";
import { useState } from "react";
import { useRouter } from "~/components/navigation";
import { api } from "~/trpc/react";
import { MEMO_DELETING_EVENT } from "~/lib/conversation";
import { calendarFile } from "~/lib/calendar";
export function MemoTools({
  id,
  ready,
  shareToken,
  children,
}: {
  id: string;
  ready: boolean;
  shareToken: string | null;
  children?: React.ReactNode;
}) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [date, setDate] = useState("");
  const [title, setTitle] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const remove = api.memos.delete.useMutation({
    // Stop playback and pending answers before deletion can race with a lookup.
    onMutate: () => { window.dispatchEvent(new Event(MEMO_DELETING_EVENT)); },
    onSuccess: async () => {
      await forgetDeletedMemo(queryClient, id);
      router.replace("/");
    },
  });
  const share = api.memos.share.useMutation({
    onSuccess: async () => {
      setCopyMessage("");
      await utils.memos.byId.invalidate({ id });
    },
  });
  const reminder = api.memos.reminder.useMutation({
    onSuccess: (data) => setTitle(data.title),
  });
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/share/${shareToken}`,
      );
      setCopyMessage("Link copied.");
    } catch {
      setCopyMessage("Copy the link using the Open public memo link below.");
    }
  }
  function download() {
    try {
      setDownloadError("");
      const content = calendarFile(
        title,
        reminder.data?.description ?? "",
        new Date(date).toISOString(),
        crypto.randomUUID(),
      );
      const url = URL.createObjectURL(
        new Blob([content], { type: "text/calendar;charset=utf-8" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "memo-reminder.ics";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDownloadError("Choose a valid date and time.");
    }
  }
  return (
    <section className="panel side memo-tools" aria-labelledby="tools-heading">
      <h2 id="tools-heading">Tools</h2>
      {ready && (
        <>
          <div>
            <h2 className="label">Calendar reminder</h2>
            <button
              className="btn"
              disabled={reminder.isPending}
              onClick={() => reminder.mutate({ id })}
            >
              {reminder.isPending
                ? "Finding your next step…"
                : "Turn into a reminder"}
            </button>
            {reminder.data && (
              <form
                className="assistant-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  download();
                }}
              >
                <label>
                  Reminder
                  <input
                    value={title}
                    maxLength={160}
                    required
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <p>{reminder.data.description}</p>
                {reminder.data.suggestedTime && (
                  <p className="note">
                    You mentioned: “{reminder.data.suggestedTime}”
                  </p>
                )}
                <label>
                  When (your local time)
                  <input
                    type="datetime-local"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                <button className="btn" disabled={!date || !title.trim()}>
                  Download calendar reminder
                </button>
                <p className="note">
                  Import the .ics file into your calendar. Includes a reminder
                  10 minutes before.
                </p>
              </form>
            )}
            {(reminder.error || downloadError) && (
              <p role="alert" className="error-text">
                {reminder.error?.message ?? downloadError}
              </p>
            )}
          </div>
          <div>
            <h2 className="label">Public link</h2>
            <p className="note">
              Anyone with the link can read this memo’s summary, quote, and full
              transcript. Original audio and drafts stay private.
            </p>
            {shareToken ? (
              <div className="turn-buttons">
                <button className="btn" onClick={() => void copyLink()}>
                  Copy public link
                </button>
                <a
                  className="link-btn"
                  href={`/share/${shareToken}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open public memo
                </a>
                <button
                  className="link-btn"
                  disabled={share.isPending}
                  onClick={() => share.mutate({ id, enabled: false })}
                >
                  Revoke link
                </button>
              </div>
            ) : (
              <button
                className="btn"
                disabled={share.isPending}
                onClick={() => share.mutate({ id, enabled: true })}
              >
                {share.isPending ? "Creating link…" : "Create public link"}
              </button>
            )}
            {copyMessage && <p role="status">{copyMessage}</p>}
            {share.error && (
              <p role="alert" className="error-text">
                {share.error.message}
              </p>
            )}
          </div>
        </>
      )}
      {children}
      <div>
        <h2 className="label">Delete note</h2>
        {confirm ? (
          <div>
            <p>
              Delete this note, its recording, saved drafts, and public link?
              This cannot be undone.
            </p>
            <div className="turn-buttons">
              <button
                className="btn danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate({ id })}
              >
                {remove.isPending ? "Deleting…" : "Delete permanently"}
              </button>
              <button
                className="btn"
                disabled={remove.isPending}
                onClick={() => setConfirm(false)}
              >
                Keep note
              </button>
            </div>
          </div>
        ) : (
          <button className="link-btn danger" onClick={() => setConfirm(true)}>
            Delete note
          </button>
        )}
        {remove.error && (
          <p role="alert" className="error-text">
            {remove.error.message}
          </p>
        )}
      </div>
    </section>
  );
}
