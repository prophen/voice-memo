"use client";
import { useState } from "react";
import { api } from "~/trpc/react";
import type { CreativeDirection } from "~/lib/story-video";
import type { Board } from "~/lib/story-people";

const directions = {
  cinematic: "Connect scenes through lighting, gestures and recurring details.",
  literal: "Stay close to the actions and objects in your recording.",
  poetic: "Use visual metaphors and recurring colors to express the mood.",
};
export function DirectionChoice({
  initial = "cinematic",
}: {
  initial?: CreativeDirection;
}) {
  const [value, setValue] = useState(initial);
  return (
    <label>
      Creative direction{" "}
      <select
        name="creativeDirection"
        value={value}
        onChange={(e) => setValue(e.target.value as CreativeDirection)}
      >
        <option value="cinematic">Cinematic</option>
        <option value="literal">Literal</option>
        <option value="poetic">Poetic</option>
      </select>
      <span className="note" style={{ display: "block" }}>
        {directions[value]}
      </span>
    </label>
  );
}

type Suggestion = { id: string; description: string };
export function StoryDescriptions({
  board,
  target,
  initial,
  disabled,
  onReview,
  onSave,
}: {
  board: Board;
  target: { projectId: string; revision: number };
  initial?: CreativeDirection;
  disabled: boolean;
  onReview: (reviewing: boolean) => void;
  onSave: (changes: Suggestion[]) => void;
}) {
  const improve = api.stories.improve.useMutation({ retry: false, gcTime: 0 });
  const [draft, setDraft] = useState<(Suggestion & { selected: boolean })[]>();
  const selected =
    draft?.filter(
      (s, i) =>
        s.selected && s.description.trim() !== board.scenes[i]?.description,
    ) ?? [];
  function discard() {
    setDraft(undefined);
    improve.reset();
    onReview(false);
  }
  if (!draft)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const mode = new FormData(e.currentTarget).get(
            "creativeDirection",
          ) as CreativeDirection;
          onReview(true);
          improve.mutate(
            { ...target, mode },
            {
              onSuccess: (scenes) =>
                setDraft(scenes.map((s) => ({ ...s, selected: true }))),
              onError: () => onReview(false),
            },
          );
        }}
      >
        <fieldset disabled={disabled || improve.isPending}>
          <legend>Scene descriptions</legend>
          <DirectionChoice initial={initial} />
          <p className="note">
            One OpenAI request uses the timed transcript and current
            descriptions for all scenes. You can review the suggestions before
            saving. No photos are sent or generated.
          </p>
          <button className="btn">
            {improve.isPending
              ? "Writing descriptions…"
              : "Improve descriptions"}
          </button>
          {improve.error && <p role="alert">{improve.error.message}</p>}
        </fieldset>
      </form>
    );
  function update(
    index: number,
    patch: Partial<
      Pick<NonNullable<typeof draft>[number], "description" | "selected">
    >,
  ) {
    setDraft((items) =>
      items?.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (selected.length)
          onSave(
            selected.map(({ id, description }) => ({
              id,
              description: description.trim(),
            })),
          );
      }}
    >
      <h3>Review scene descriptions</h3>
      <p className="note">
        Edit the suggestions or uncheck scenes to keep your wording. Your
        illustrations stay in place until you choose to regenerate them.
      </p>
      <label>
        <input
          type="checkbox"
          checked={draft.every((s) => s.selected)}
          onChange={(e) =>
            setDraft(draft.map((s) => ({ ...s, selected: e.target.checked })))
          }
        />{" "}
        Select all scenes
      </label>
      {draft.map((s, i) => (
        <fieldset key={s.id}>
          <legend>Scene {i + 1}</legend>
          <p className="note">Current description</p>
          <p>{board.scenes[i]?.description}</p>
          <label>
            <input
              type="checkbox"
              checked={s.selected}
              onChange={(e) => update(i, { selected: e.target.checked })}
            />{" "}
            Use suggestion for scene {i + 1}
          </label>
          <textarea
            aria-label={"Suggested description for scene " + (i + 1)}
            rows={5}
            disabled={!s.selected}
            value={s.description}
            maxLength={2000}
            required
            onChange={(e) => update(i, { description: e.target.value })}
          />
        </fieldset>
      ))}
      <button
        className="btn primary"
        disabled={
          !selected.length || selected.some((s) => !s.description.trim())
        }
      >
        Apply {selected.length}{" "}
        {selected.length === 1 ? "description" : "descriptions"}
      </button>
      <button type="button" className="btn" onClick={discard}>
        Discard suggestions
      </button>
    </form>
  );
}
