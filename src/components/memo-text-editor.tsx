"use client";
import { useMemo, useState } from "react";
import { wordCorrections } from "~/lib/word-corrections";
import { api } from "~/trpc/react";
import { MAX_MEMO_TEXT, MAX_SPELLCHECK_TEXT } from "~/lib/memo-edit";

export function MemoTextEditor({
  id,
  field,
  text,
}: {
  id: string;
  field: "transcript" | "summary";
  text: string;
}) {
  const utils = api.useUtils();
  const [draft, setDraft] = useState<string | null>(null);
  const [original, setOriginal] = useState(text);
  const [beforeSuggestion, setBeforeSuggestion] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [applyThroughout, setApplyThroughout] = useState(true);
  const corrections = useMemo(
    () => (draft === null ? [] : wordCorrections(original, draft)),
    [original, draft],
  );
  async function refresh() {
    await Promise.all([
      utils.memos.byId.invalidate({ id }),
      utils.memos.list.invalidate(),
      utils.memos.digest.invalidate(),
      utils.memos.shared.invalidate(),
    ]);
  }
  const save = api.memos.updateText.useMutation({
    onSuccess: async () => {
      setDraft(null);
      setMessage("Corrections saved.");
      await refresh();
    },
  });
  const spelling = api.memos.correctSpelling.useMutation({
    onSuccess: (result, input) => {
      setBeforeSuggestion(input.text);
      setDraft(result.text);
      setMessage(
        result.text === input.text
          ? "No spelling changes suggested."
          : "Review the suggested corrections, then save.",
      );
    },
  });
  const busy = save.isPending || spelling.isPending;
  return (
    <div className="memo-text-editor">
      {draft === null ? (
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            setApplyThroughout(true);
            setOriginal(text);
            setDraft(text);
            setMessage("");
            setBeforeSuggestion(null);
            save.reset();
            spelling.reset();
          }}
        >
          Correct {field}
        </button>
      ) : (
        <form
          className="assistant-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && draft.trim() && draft !== original)
              save.mutate({
                id,
                field,
                text: draft,
                original,
                applyThroughout,
              });
          }}
        >
          <label htmlFor={`${field}-edit`}>Edit {field}</label>
          <textarea
            id={`${field}-edit`}
            value={draft}
            rows={field === "transcript" ? 12 : 6}
            maxLength={MAX_MEMO_TEXT}
            spellCheck
            disabled={busy}
            onChange={(event) => {
              setDraft(event.target.value);
              setMessage("");
            }}
          />
          <p className="note">
            Edit directly or check spelling for suggestions. Changes appear on
            shared links after saving. Saved drafts and previously sent emails
            stay unchanged.
          </p>
          {corrections.length > 0 && (
            <div>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={applyThroughout}
                  disabled={busy}
                  onChange={(event) => setApplyThroughout(event.target.checked)}
                />
                Apply these word corrections throughout this memo
              </label>
              <p className="note">
                Updates matching whole words in the transcript, summary, title,
                quote, and tags, including capitalization variants.
              </p>
              <ul aria-label="Word corrections">
                {corrections.map(({ from, to }) => (
                  <li key={from}>
                    {from} → {to}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {draft !== original && corrections.length === 0 && (
            <p className="note">
              No unambiguous word replacements detected. Only this {field} will
              change.
            </p>
          )}
          <div className="turn-buttons">
            <button
              type="button"
              className="btn"
              disabled={
                busy || !draft.trim() || draft.length > MAX_SPELLCHECK_TEXT
              }
              onClick={() => {
                setMessage("");
                spelling.mutate({ id, text: draft });
              }}
            >
              {spelling.isPending ? "Checking spelling…" : "Check spelling"}
            </button>
            {beforeSuggestion !== null && (
              <button
                type="button"
                className="link-btn"
                disabled={busy}
                onClick={() => {
                  setDraft(beforeSuggestion);
                  setBeforeSuggestion(null);
                  setMessage("Suggestion undone.");
                }}
              >
                Undo spelling suggestion
              </button>
            )}
            <button
              type="submit"
              className="btn primary"
              disabled={busy || !draft.trim() || draft === original}
            >
              {save.isPending ? "Saving…" : "Save corrections"}
            </button>
            <button
              type="button"
              className="link-btn"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setMessage("");
                save.reset();
                spelling.reset();
                void refresh();
              }}
            >
              Cancel
            </button>
          </div>
          {draft.length > MAX_SPELLCHECK_TEXT && (
            <p className="note">
              Automatic spelling checks support up to 20,000 characters. You can
              still edit and save this text manually.
            </p>
          )}
          {(save.error || spelling.error) && (
            <p className="error-text" role="alert">
              {save.error?.message ?? spelling.error?.message}
            </p>
          )}
        </form>
      )}
      <p className="note" role="status">
        {message}
      </p>
    </div>
  );
}
