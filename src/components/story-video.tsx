"use client";
/* eslint-disable @next/next/no-img-element -- Session-protected images must be fetched directly by the signed-in browser. */
import {
  defaultAppearance,
  fonts,
  fontNames,
  palettes,
  paletteNames,
} from "../../renderer/caption-style.mjs";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { api } from "~/trpc/react";
import { durationLabel } from "~/lib/memo";
import { DirectionChoice, StoryDescriptions } from "./story-descriptions";
import type { CreativeDirection } from "~/lib/story-video";
import { AvatarLibrary } from "./story-avatars";
import { StoryPreview } from "./story-preview";
import type { Board } from "~/lib/story-people";

const styles = {
  "illustrated-memories": "Illustrated memories",
  "caption-story": "Caption story",
  scrapbook: "Scrapbook",
};
const styleNotes = {
  "illustrated-memories": "Pictures drawn from your story",
  "caption-story": "Large captions on calm colour",
  scrapbook: "Your own photos, one per scene",
};
const phases = {
  plan: "Planning scenes",
  align: "Timing captions",
  generate: "Illustrating a scene",
  render: "Exporting video",
};
const steps = [
  ["setup", "Setup"],
  ["people", "People"],
  ["scenes", "Scenes"],
  ["illustrate", "Illustrate"],
  ["captions", "Captions"],
  ["export", "Export"],
] as const;
type Step = (typeof steps)[number][0];
const accept = "image/jpeg,image/png,image/webp";
const maxMs = 180000;
const minPartMs = 5000;
const wideQuery = "(min-width: 1024px)";
type Person = Board["people"][number];
type Appearance = NonNullable<Board["appearance"]>;

/** True from the desktop breakpoint; false during server rendering. */
function useWide() {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(wideQuery);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(wideQuery).matches,
    () => false,
  );
}

/** A single-choice group of buttons that submits its value through a hidden field. */
function Choices<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: T;
  options: [T, ReactNode][];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="story-field">
      <span id={id} className="story-label">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className="story-choices"
        onKeyDown={(e) => {
          const move =
            e.key === "ArrowRight" || e.key === "ArrowDown"
              ? 1
              : e.key === "ArrowLeft" || e.key === "ArrowUp"
                ? -1
                : 0;
          if (!move) return;
          e.preventDefault();
          const i =
            (options.findIndex(([v]) => v === value) + move + options.length) %
            options.length;
          onChange(options[i]![0]);
          e.currentTarget
            .querySelectorAll<HTMLButtonElement>('[role="radio"]')
            [i]?.focus();
        }}
      >
        {options.map(([v, content]) => (
          <button
            type="button"
            role="radio"
            aria-checked={v === value}
            tabIndex={v === value ? 0 : -1}
            className="story-choice"
            key={v}
            onClick={() => onChange(v)}
          >
            {content}
          </button>
        ))}
      </div>
      <input type="hidden" name={name} value={value} />
    </div>
  );
}

type Part = { startMs: number; endMs: number };
/** Choose up to three minutes of a longer recording. The recording stays whole. */
function PartPicker({
  durationMs,
  audioUrl,
  value,
  onChange,
}: {
  durationMs: number;
  audioUrl: string | null;
  value: Part;
  onChange: (part: Part) => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const last = Math.ceil(durationMs / 1000);
  const ms = (s: number) => Math.min(durationMs, s * 1000);
  function setStart(startMs: number) {
    const endMs = Math.min(
      durationMs,
      Math.max(value.endMs, startMs + minPartMs),
      startMs + maxMs,
    );
    onChange({ startMs: Math.min(startMs, endMs - minPartMs), endMs });
  }
  function setEnd(endMs: number) {
    const startMs = Math.max(
      0,
      Math.min(value.startMs, endMs - minPartMs),
      endMs - maxMs,
    );
    onChange({ startMs, endMs: Math.max(endMs, startMs + minPartMs) });
  }
  const label = (t: number) => durationLabel(t);
  return (
    <fieldset className="story-part">
      <legend>Choose a part · up to 3:00</legend>
      <p className="note">
        This memo is {label(durationMs)}. A video can use up to 3:00 of it. Your
        recording stays whole; the video uses only this part, with captions
        timed from the same recording.
      </p>
      <div className="story-part-bar" aria-hidden="true">
        <span
          style={{
            left: (value.startMs / durationMs) * 100 + "%",
            width: ((value.endMs - value.startMs) / durationMs) * 100 + "%",
          }}
        />
      </div>
      <p className="story-part-range" aria-live="polite">
        {label(value.startMs)}–{label(value.endMs)} ·{" "}
        {label(value.endMs - value.startMs)}
      </p>
      <label>
        Start
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={Math.round(value.startMs / 1000)}
          aria-valuetext={label(value.startMs)}
          onChange={(e) => setStart(ms(Number(e.target.value)))}
        />
      </label>
      <label>
        End
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={Math.ceil(value.endMs / 1000)}
          aria-valuetext={label(value.endMs)}
          onChange={(e) => setEnd(ms(Number(e.target.value)))}
        />
      </label>
      {audioUrl && (
        <>
          <button
            type="button"
            className="btn"
            aria-pressed={playing}
            onClick={() => {
              const media = audio.current;
              if (!media) return;
              if (playing) return media.pause();
              media.currentTime = value.startMs / 1000;
              void media.play().catch(() => setPlaying(false));
            }}
          >
            {playing ? "Stop" : "Play this part"}
          </button>
          <audio
            ref={audio}
            preload="none"
            src={audioUrl}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => {
              if (e.currentTarget.currentTime * 1000 >= value.endMs)
                e.currentTarget.pause();
            }}
          />
        </>
      )}
      <input type="hidden" name="clipStart" value={value.startMs} />
      <input type="hidden" name="clipEnd" value={value.endMs} />
    </fieldset>
  );
}

function CaptionChoices({
  board,
  onDirty,
  onSave,
}: {
  board: Board;
  onDirty: (changed: boolean) => void;
  onSave: (appearance: Appearance) => void;
}) {
  const saved = board.appearance ?? defaultAppearance;
  const [draft, setDraft] = useState<Appearance>(saved);
  const palette = palettes[draft.palette];
  const changed = (a: Appearance) =>
    a.font !== saved.font || a.palette !== saved.palette;
  function update(next: Appearance) {
    setDraft(next);
    onDirty(changed(next));
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed(draft)) onSave(draft);
      }}
    >
      <label>
        Caption font{" "}
        <select
          value={draft.font}
          onChange={(e) =>
            update({ ...draft, font: e.target.value as Appearance["font"] })
          }
        >
          {fontNames.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label>
        Color palette{" "}
        <select
          value={draft.palette}
          onChange={(e) =>
            update({
              ...draft,
              palette: e.target.value as Appearance["palette"],
            })
          }
        >
          {paletteNames.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <div
        dir="auto"
        style={{
          fontFamily: fonts[draft.font],
          color: palette.text,
          background: `radial-gradient(ellipse at 20% 110%,${palette.glow},transparent 67%),${palette.base}`,
          padding: "2rem 1rem",
          borderRadius: "var(--r-ctl)",
          fontSize: "1.3rem",
          fontWeight: 700,
          textAlign: "center",
        }}
      >
        {board.captions[0]?.text ?? "Your captions"}
      </div>
      {changed(draft) && (
        <>
          <button className="btn primary">Save caption style</button>
          <button type="button" className="btn" onClick={() => update(saved)}>
            Discard edits
          </button>
        </>
      )}
    </form>
  );
}

const seconds = (ms: number) => (ms / 1000).toFixed(1);

export function StoryVideo({
  memoId,
  audioUrl,
  durationMs,
}: {
  memoId: string;
  audioUrl: string | null;
  durationMs?: number;
}) {
  const [creationStyle, setCreationStyle] = useState<keyof typeof styles>(
    "illustrated-memories",
  );
  const [illustration, setIllustration] = useState<"gouache" | "cartoon">(
    "gouache",
  );
  const [aspect, setAspect] = useState<"portrait" | "landscape">("portrait");
  const long = durationMs !== undefined && durationMs > maxMs;
  const [part, setPart] = useState<Part>({ startMs: 0, endMs: maxMs });
  const [projectId, select] = useState<string>();
  const [imageTarget, setImageTarget] = useState<string>();
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [dirty, setDirty] = useState<string>();
  // Remembered per video: the chosen step, the chosen scene and the caption check.
  const [chosen, choose] = useState<Record<string, Step>>({});
  const [picked, pick] = useState<Record<string, string>>({});
  const [reviewed, setReviewed] = useState<string>();
  const wide = useWide();
  const uid = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const centred = useRef("");
  useEffect(() => {
    // Keep the current step in the middle of the mobile step row.
    const list = tabs.current;
    const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !tab || centred.current === tab.id) return;
    centred.current = tab.id;
    if (list.scrollWidth > list.clientWidth)
      list.scrollLeft =
        tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
  });
  const state = api.stories.state.useQuery(
    { memoId, projectId },
    {
      gcTime: 0,
      refetchInterval: (q) =>
        q.state.data?.jobs.some(
          (j) => j.state === "queued" || j.state === "running",
        )
          ? 4000
          : false,
    },
  );
  const create = api.stories.create.useMutation(),
    draft = api.stories.draft.useMutation(),
    start = api.stories.start.useMutation(),
    edit = api.stories.edit.useMutation(),
    cancel = api.stories.cancel.useMutation(),
    remove = api.stories.remove.useMutation();
  const share = api.stories.share.useMutation(),
    revoke = api.stories.revoke.useMutation();
  const utils = api.useUtils();
  if (!state.data)
    return state.isError ? (
      <button className="btn" onClick={() => void state.refetch()}>
        Retry loading videos
      </button>
    ) : null;
  const { enabled, unlimitedImages, video, board, jobs, ids } = state.data;
  const active = jobs.find(
    (j) => j.state === "queued" || j.state === "running",
  );
  const last = jobs.find((j) => j.revision === video?.revision);
  const imageFailure =
    last?.phase === "generate" && last.state === "failed"
      ? last.error === "budget_exceeded"
        ? unlimitedImages
          ? "This attempt hit an image limit. Your account now has unlimited image generations. Try again."
          : "Image limit reached. You can make 4 attempts per scene, 24 per video and 30 per day. Only the daily limit resets at midnight UTC."
        : last.error === "refused"
          ? "OpenAI declined this image. Review the description and references before retrying."
          : "The image could not be generated. Check the scene and try again."
      : undefined;
  function imageStatus(key: string) {
    if (imageTarget === key && error) return <p role="alert">{error}</p>;
    if (
      (imageTarget === key && busy) ||
      (active?.phase === "generate" &&
        active.idempotencyKey.startsWith(key + "."))
    )
      return <p role="status">Generating…</p>;
    if (!active && imageFailure && last?.idempotencyKey.startsWith(key + "."))
      return <p role="alert">{imageFailure}</p>;
  }
  const target = { projectId: video?.id ?? "", revision: video?.revision ?? 0 };
  const base = "/api/story/" + target.projectId + "/";
  const style = video?.settings.style;
  const illustrated = style === "illustrated-memories";
  const complete =
    board &&
    board.scenes.every(
      (s) => style === "caption-story" || s.assetIds.length === 1,
    );
  const missing = board?.scenes.filter((s) => !s.assetIds.length).length ?? 0;
  const batch =
    active?.phase === "generate" && active.idempotencyKey?.startsWith("batch.")
      ? Number(active.idempotencyKey.split(".")[1])
      : 0;
  const key = video?.id ?? "";
  const checkKey = video ? video.id + ":" + video.revision : "";
  const captionsChecked = !!video && reviewed === checkKey;
  const exported = jobs.find((j) => j.output && j.revision === video?.revision);

  // Steps: which exist for this video, which one needs doing next, and the lock.
  const available = (s: Step) =>
    s === "setup" ||
    (s === "export"
      ? !!video
      : s === "people"
        ? enabled
        : enabled && !!board && (s !== "illustrate" || illustrated));
  const next: Step =
    !video || (enabled && !board)
      ? "setup"
      : !enabled
        ? "export"
        : illustrated && missing
          ? "illustrate"
          : style === "scrapbook" && missing
            ? "scenes"
            : board?.reviewCaptions && !captionsChecked
              ? "captions"
              : "export";
  const lock: Step | undefined = active
    ? active.phase === "render"
      ? "export"
      : active.phase === "generate"
        ? batch
          ? "illustrate"
          : "scenes"
        : "setup"
    : undefined;
  const remembered = chosen[key];
  const step: Step =
    lock ?? (remembered && available(remembered) ? remembered : next);
  const canGo = (s: Step) => s === step || (!lock && !dirty && available(s));
  const order = steps.map(([s]) => s).filter(canGo);
  const after = (s: Step) =>
    steps
      .map(([id]) => id)
      .slice(steps.findIndex(([id]) => id === s) + 1)
      .find(canGo);
  const tabId = (s: Step) => uid + "tab-" + s;
  const panelId = (s: Step) => uid + "panel-" + s;
  function go(s: Step, focus: "tab" | "panel" = "panel") {
    if (!canGo(s)) return;
    choose((m) => ({ ...m, [key]: s }));
    setPreview(false);
    requestAnimationFrame(() =>
      document.getElementById(focus === "tab" ? tabId(s) : panelId(s))?.focus(),
    );
  }
  function onTabKey(e: KeyboardEvent<HTMLElement>) {
    const i = order.indexOf(step);
    const s =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? order[(i + 1) % order.length]
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? order[(i - 1 + order.length) % order.length]
          : e.key === "Home"
            ? order[0]
            : e.key === "End"
              ? order[order.length - 1]
              : undefined;
    if (!s) return;
    e.preventDefault();
    go(s, "tab");
  }
  const activeScene =
    active?.phase === "generate"
      ? board?.scenes.find((s) => active.idempotencyKey?.startsWith(s.id + "."))
      : undefined;
  const dirtyScene = board?.scenes.find((s) => s.id === dirty);
  const scene =
    activeScene ??
    dirtyScene ??
    board?.scenes.find((s) => s.id === picked[key]) ??
    board?.scenes.find((s) => !s.assetIds.length) ??
    board?.scenes[0];
  const sceneNumber = scene ? board!.scenes.indexOf(scene) + 1 : 0;
  const sceneText = (s: { startMs: number; endMs: number }) =>
    board?.captions
      .filter((c) => c.startMs >= s.startMs && c.startMs < s.endMs)
      .map((c) => c.text)
      .join(" ") ?? "";
  const styleName =
    video?.settings.illustrationStyle === "cartoon"
      ? "Cartoon"
      : video && styles[video.settings.style];
  const count = board?.scenes.length ?? 0;
  const values: Record<Step, string> = {
    setup: video
      ? styleName +
        " · " +
        (video.settings.aspect === "portrait" ? "Portrait" : "Landscape")
      : "Choose a style",
    people: board?.people.length
      ? board.people.map((p) => p.label).join(", ")
      : style && !illustrated
        ? "Not used in this style"
        : "Optional",
    scenes: board
      ? count + (count === 1 ? " scene" : " scenes")
      : "After planning",
    illustrate:
      style && !illustrated
        ? "Not used in this style"
        : board
          ? count - missing + " of " + count + " illustrated"
          : "After planning",
    captions: board
      ? board.reviewCaptions
        ? captionsChecked
          ? "Checked"
          : "Needs a check"
        : board.captions.length +
          (board.captions.length === 1 ? " line" : " lines")
      : "After planning",
    export:
      active?.phase === "render"
        ? "Exporting…"
        : exported
          ? "Version " + exported.revision + " ready"
          : video
            ? "Version " + video.revision
            : "After planning",
  };

  const switchTo = (id?: string) => {
    select(id);
    setPreview(false);
    setDirty(undefined);
    report("");
  };
  async function run(fn: () => Promise<unknown>, imageKey?: string) {
    setImageTarget(imageKey);
    setBusy(true);
    report("");
    try {
      await fn();
      setDirty(undefined);
      setPreview(false);
    } catch (e) {
      report(e instanceof Error ? e.message : "Please try again.");
    } finally {
      await utils.stories.state.invalidate({ memoId });
      setBusy(false);
    }
  }
  const begin = (
    phase: "plan" | "generate" | "render",
    sceneId?: string,
    reviewedCaptions?: true,
  ) =>
    run(
      () =>
        start.mutateAsync({
          ...target,
          phase,
          sceneId,
          missingOnly: phase === "generate" && !sceneId ? true : undefined,
          reviewedCaptions,
          requestId: crypto.randomUUID(),
        }),
      phase === "generate" ? (sceneId ?? "batch") : undefined,
    );
  function upload(
    file: File | undefined,
    kind: "photo" | "reference",
    id: string,
    label = "",
    replace = "",
  ) {
    if (!file) return;
    void run(async () => {
      if (!file.size || file.size > 8388608)
        throw Error("Choose a photo up to 8 MB.");
      const res = await fetch(base + kind + "/" + id, {
        method: "POST",
        body: file,
        headers: {
          "x-voice-memo": "1",
          "x-revision": String(target.revision),
          ...(kind === "reference"
            ? {
                "x-permission": "yes",
                "x-label": encodeURIComponent(label),
                "x-replace": replace,
              }
            : {}),
        },
      });
      if (!res.ok)
        throw Error(
          "Could not save this photo. Check the format and scene limits, then try again.",
        );
    });
  }
  function reference(person?: Person, replace?: string) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const file = form.get("photo");
          if (file instanceof File)
            upload(
              file,
              "reference",
              person?.id ?? crypto.randomUUID(),
              (form.get("label") as string | null) ?? "",
              replace,
            );
        }}
      >
        {!person && (
          <label>
            Person’s name or nickname{" "}
            <input name="label" required maxLength={80} />
          </label>
        )}
        <label>
          {replace ? "Replacement image" : "Photo or character sheet"}{" "}
          <input type="file" name="photo" accept={accept} required />
        </label>
        <label>
          <input type="checkbox" required /> I have permission to use this image
          and send it to OpenAI for illustration.
        </label>
        <button className="btn">
          {replace ? "Replace image" : "Add reference"}
        </button>
      </form>
    );
  }
  const nextButton = (s: Step) => {
    const to = after(s);
    return (
      to && (
        <button type="button" className="btn" onClick={() => go(to)}>
          Next: {steps.find(([id]) => id === to)![1]}
        </button>
      )
    );
  };
  const captionCheck = (required: boolean) => (
    <label>
      <input
        name={required ? "reviewedCaptions" : undefined}
        type="checkbox"
        required={required}
        checked={captionsChecked}
        onChange={(e) => setReviewed(e.target.checked ? checkKey : undefined)}
      />{" "}
      I checked the timed captions against the recording.
    </label>
  );
  const panel = (s: Step, title: string, children: ReactNode) => (
    <div
      role="tabpanel"
      id={panelId(s)}
      aria-labelledby={tabId(s)}
      tabIndex={-1}
      hidden={s !== step}
      className="story-panel"
      key={s}
    >
      <h3>{title}</h3>
      {children}
    </div>
  );
  const aspectNow = video?.settings.aspect ?? aspect;
  const appearance = board?.appearance ?? defaultAppearance;
  const palette = palettes[appearance.palette];

  const createForm = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void run(async () =>
          switchTo(
            await create.mutateAsync({
              memoId,
              requestId: crypto.randomUUID(),
              style: data.get("style") as keyof typeof styles,
              illustrationStyle:
                data.get("illustrationStyle") === "cartoon"
                  ? "cartoon"
                  : undefined,
              creativeDirection:
                (data.get("creativeDirection") as CreativeDirection | null) ??
                undefined,
              aspect: data.get("aspect") as "portrait" | "landscape",
              clip: data.has("clipStart")
                ? {
                    startMs: Number(data.get("clipStart")),
                    endMs: Number(data.get("clipEnd")),
                  }
                : undefined,
            }),
          ),
        );
      }}
    >
      <p className="note">
        Use your original recording and timed captions, up to 3 minutes. OpenAI
        processes the recording and transcript to plan scenes. Choose when to
        generate images and export.{" "}
        {unlimitedImages
          ? "Unlimited image generations for your account. OpenAI charges apply."
          : "Up to 4 images per scene, 24 per video and 30 per day."}{" "}
        Up to 5 exports per day.
      </p>
      {long && (
        <PartPicker
          durationMs={durationMs}
          audioUrl={audioUrl}
          value={part}
          onChange={setPart}
        />
      )}
      <Choices
        label="Style"
        name="style"
        value={creationStyle}
        onChange={setCreationStyle}
        options={Object.entries(styles).map(([value, title]) => [
          value as keyof typeof styles,
          <>
            <strong>{title}</strong>
            <span className="note">
              {styleNotes[value as keyof typeof styles]}
            </span>
          </>,
        ])}
      />
      {creationStyle === "illustrated-memories" && (
        <>
          <Choices
            label="Illustration style"
            name="illustrationStyle"
            value={illustration}
            onChange={setIllustration}
            options={[
              ["gouache", "Painted gouache"],
              ["cartoon", "Cartoon · expressive 2D"],
            ]}
          />
          <DirectionChoice />
        </>
      )}
      <Choices
        label="Format · can’t change later"
        name="aspect"
        value={aspect}
        onChange={setAspect}
        options={[
          ["portrait", "Portrait · 9:16"],
          ["landscape", "Landscape · 16:9"],
        ]}
      />
      <button
        disabled={busy || !!dirty || ids.length >= 20}
        className="btn primary story-main"
      >
        Plan scenes
      </button>
    </form>
  );

  return (
    <section
      className="panel story-studio"
      aria-label="Story videos"
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || !/^[1-6]$/.test(e.key))
          return;
        if (
          (e.target as HTMLElement).closest(
            "input,textarea,select,[contenteditable]",
          )
        )
          return;
        const s = steps[Number(e.key) - 1]![0];
        if (!canGo(s)) return;
        e.preventDefault();
        go(s);
      }}
    >
      <header className="story-head">
        <h2>Story videos</h2>
        {video && ids.length > 1 && (
          <label>
            Open video{" "}
            <select
              disabled={busy || !!dirty || !!active}
              value={video.id}
              onChange={(e) => switchTo(e.target.value)}
            >
              {ids.map((id, i) => (
                <option value={id} key={id}>
                  Video {ids.length - i}
                </option>
              ))}
            </select>
          </label>
        )}
        {video && (
          <p className="note">
            {styleName} · {video.settings.aspect} · Version {video.revision}
          </p>
        )}
      </header>
      <div className="story-layout">
        <nav className="story-steps" aria-label="Video steps">
          <div
            ref={tabs}
            role="tablist"
            aria-orientation={wide ? "vertical" : "horizontal"}
            aria-label="Steps"
            className="story-tabs"
            onKeyDown={onTabKey}
          >
            {steps.map(([s, name], i) => (
              <button
                type="button"
                role="tab"
                key={s}
                id={tabId(s)}
                aria-selected={s === step}
                aria-controls={panelId(s)}
                tabIndex={s === step ? 0 : -1}
                disabled={!canGo(s)}
                className="story-tab"
                onClick={() => go(s)}
              >
                <span className="story-tab-num" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="story-tab-text">
                  <span className="story-tab-name">{name}</span>
                  <span className="story-tab-value">{values[s]}</span>
                </span>
              </button>
            ))}
          </div>
          {lock ? (
            <p className="note story-hint">
              Other steps open when this job finishes.
            </p>
          ) : dirty ? (
            <p className="note story-hint">
              Save or discard your edits to switch steps.
            </p>
          ) : (
            <p className="note story-hint story-keys">
              Press <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>1</kbd>–<kbd>6</kbd> to
              switch steps
            </p>
          )}
        </nav>
        <div className="story-stage">
          {step === "export" && preview && audioUrl && video && board ? (
            <StoryPreview video={video} board={board} audioUrl={audioUrl} />
          ) : (
            <div
              className={"story-frame " + aspectNow + (board ? "" : " idle")}
            >
              {scene && board ? (
                <>
                  {scene.assetIds[0] ? (
                    <img
                      src={base + "visual/" + scene.assetIds[0]}
                      alt={scene.description}
                      style={{
                        objectPosition:
                          (scene.crop?.x ?? 50) +
                          "% " +
                          (scene.crop?.y ?? 50) +
                          "%",
                      }}
                    />
                  ) : style === "caption-story" ? (
                    <div
                      className="story-frame-captions"
                      dir="auto"
                      style={{
                        fontFamily: fonts[appearance.font],
                        color: palette.text,
                        background: `radial-gradient(ellipse at 20% 110%,${palette.glow},transparent 67%),${palette.base}`,
                      }}
                    >
                      {sceneText(scene)}
                    </div>
                  ) : (
                    <div className="story-frame-empty">
                      {style === "scrapbook"
                        ? "No photo yet"
                        : "Not illustrated yet"}
                    </div>
                  )}
                  <span className="story-frame-tag">
                    Scene {sceneNumber} · {seconds(scene.startMs)}–
                    {seconds(scene.endMs)} s
                  </span>
                </>
              ) : (
                <div className="story-frame-empty">
                  {active
                    ? phases[active.phase] + "…"
                    : "Your scenes appear here after planning."}
                </div>
              )}
            </div>
          )}
          {board && (
            <div className="story-scenes" role="group" aria-label="Scenes">
              {board.scenes.map((s, i) => (
                <button
                  type="button"
                  key={s.id}
                  className={"story-thumb " + aspectNow}
                  aria-pressed={s.id === scene?.id}
                  aria-label={
                    "Scene " +
                    (i + 1) +
                    (style !== "caption-story" && !s.assetIds.length
                      ? ", no picture yet"
                      : "")
                  }
                  disabled={!!dirty && s.id !== scene?.id}
                  onClick={() => pick((m) => ({ ...m, [key]: s.id }))}
                >
                  {s.assetIds[0] ? (
                    <img src={base + "visual/" + s.assetIds[0]} alt="" />
                  ) : (
                    <span
                      className={style === "caption-story" ? "filled" : "empty"}
                    />
                  )}
                  <span className="story-thumb-n">{i + 1}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="story-side">
          {error && <p role="alert">{error}</p>}
          {video &&
            (active ? (
              <div role="status" className="story-job">
                {batch ? (
                  <>
                    <p>
                      Illustrating scenes · {batch - missing} of {batch} saved
                    </p>
                    <progress
                      aria-label="Illustrations saved"
                      value={batch - missing}
                      max={batch}
                    />
                    <p>
                      About {Math.ceil(missing / 3) * 15} seconds remaining.
                      Time varies by scene.
                    </p>
                  </>
                ) : active.phase === "render" && state.data.progress != null ? (
                  <>
                    <p>
                      {state.data.progress === 99
                        ? "Finishing MP4"
                        : "Exporting MP4 · " + state.data.progress + "%"}
                    </p>
                    <progress
                      aria-label="MP4 export"
                      value={state.data.progress}
                      max={100}
                    />
                  </>
                ) : (
                  <>{phases[active.phase]}… </>
                )}
                You can leave and return here.{" "}
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => void run(() => cancel.mutateAsync(active.id))}
                >
                  Cancel
                </button>
              </div>
            ) : (
              last &&
              (last.state === "failed" || last.state === "cancelled") && (
                <p role="status">
                  {imageFailure ?? (
                    <>
                      {phases[last.phase]}{" "}
                      {last.state === "cancelled"
                        ? "was cancelled."
                        : last.error === "budget_exceeded"
                          ? "reached the generation limit."
                          : last.error === "refused"
                            ? "could not be completed. Review the scene description and reference photos before retrying."
                            : last.error === "empty_clip"
                              ? "stopped because no speech is fully inside the chosen part. Make a new video with a different part."
                              : last.error === "caption_mismatch"
                                ? "stopped because the timed words differ substantially from your transcript. Check the transcript against the recording before retrying."
                                : last.error === "uncertain_timing"
                                  ? "stopped because the speech timestamps were unreliable. Your recording is unchanged."
                                  : last.error === "invalid_source"
                                    ? "failed because captions could not be matched to this recording."
                                    : last.phase === "plan"
                                      ? last.error === "invalid_output"
                                        ? "returned an unusable scene plan."
                                        : "could not finish. Your recording is unchanged."
                                      : "failed. Check the scene or try again."}
                    </>
                  )}
                </p>
              )
            ))}

          {panel(
            "setup",
            video ? "Video settings" : "Set up the video",
            <>
              {video && (
                <>
                  <p className="note">
                    These are fixed for this video. To change them, make a new
                    video.
                  </p>
                  <dl className="story-summary">
                    <dt>Style</dt>
                    <dd>{styleName}</dd>
                    {illustrated && (
                      <>
                        <dt>Direction</dt>
                        <dd>
                          {
                            {
                              cinematic: "Cinematic",
                              literal: "Literal",
                              poetic: "Poetic",
                            }[video.settings.creativeDirection ?? "cinematic"]
                          }
                        </dd>
                      </>
                    )}
                    {video.settings.clip && (
                      <>
                        <dt>Part</dt>
                        <dd>
                          {durationLabel(video.settings.clip.startMs)}–
                          {durationLabel(video.settings.clip.endMs)} of the
                          recording
                        </dd>
                      </>
                    )}
                    <dt>Format</dt>
                    <dd>
                      {video.settings.aspect === "portrait"
                        ? "Portrait · 9:16"
                        : "Landscape · 16:9"}
                    </dd>
                    <dt>Version</dt>
                    <dd>{video.revision}</dd>
                  </dl>
                </>
              )}
              {video && enabled && !board && !active && (
                <>
                  {state.data.canDraft && (
                    <>
                      <p>
                        Your timed captions are saved. Build an editable draft
                        from them without another AI request, or retry AI
                        planning.
                      </p>
                      <button
                        className="btn primary"
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            draft.mutateAsync({ projectId: video.id }),
                          )
                        }
                      >
                        Use saved captions
                      </button>
                    </>
                  )}
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => void begin("plan")}
                  >
                    Retry planning
                  </button>
                </>
              )}
              {enabled &&
                (video ? (
                  <details>
                    <summary>New video</summary>
                    {createForm}
                  </details>
                ) : (
                  createForm
                ))}
            </>,
          )}

          {panel(
            "people",
            "People",
            <>
              <p className="note">
                Add the people you want drawn. Thoughtjar never names or guesses
                who is in your memo. Choose who appears in each scene on the
                Scenes step.
              </p>
              {enabled && (
                <AvatarLibrary
                  unlimitedImages={unlimitedImages}
                  avatars={state.data.avatars ?? []}
                  disabled={busy || !!dirty || !!active}
                  refresh={() => utils.stories.state.invalidate({ memoId })}
                />
              )}
              {board && enabled && illustrated ? (
                <fieldset
                  key={video!.id + video!.revision}
                  disabled={busy || !!active}
                >
                  {video!.settings.illustrationStyle === "cartoon" && (
                    <p>
                      For a consistent avatar, reuse one sheet with front, side
                      and three-quarter views. Include it wherever the character
                      appears. Try one scene first to check the likeness before
                      illustrating the rest.
                    </p>
                  )}
                  <p>
                    Use a photo or a character sheet with several views of one
                    person. Private references guide the illustration only in
                    scenes you select. They stay out of the video. Use JPEG, PNG
                    or WebP up to 8 MB. Choose up to five images per scene.
                    Changing references clears affected illustrations. Older
                    exports still contain their original artwork. Review each
                    likeness before export.
                  </p>
                  <fieldset disabled={!!dirty}>
                    {video!.settings.illustrationStyle === "cartoon" &&
                      (state.data.avatars ?? [])
                        .filter((a) => !board.people.some((p) => p.id === a.id))
                        .map((a) => (
                          <button
                            className="btn"
                            key={a.id}
                            type="button"
                            disabled={board.people.length >= 10}
                            onClick={() =>
                              void run(async () => {
                                const res = await fetch(
                                  base + "avatar/" + a.id,
                                  {
                                    method: "POST",
                                    headers: {
                                      "x-voice-memo": "1",
                                      "x-revision": String(video!.revision),
                                    },
                                  },
                                );
                                if (!res.ok)
                                  throw Error(
                                    "Could not add that avatar. Refresh the video and try again.",
                                  );
                              })
                            }
                          >
                            Add {a.label} from My Avatars
                          </button>
                        ))}
                    {board.people.map((p) => (
                      <details key={p.id}>
                        <summary>{p.label}</summary>
                        {board.scenes.some(
                          (s) =>
                            !s.assetIds.length && !s.personIds.includes(p.id),
                        ) && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              void run(() =>
                                edit.mutateAsync({
                                  ...target,
                                  change: {
                                    type: "assignMissing",
                                    personId: p.id,
                                  },
                                }),
                              )
                            }
                          >
                            Include {p.label} in all unillustrated scenes
                          </button>
                        )}
                        {p.referenceIds.map((ref) => (
                          <div key={ref}>
                            <img
                              alt={p.label + " reference"}
                              width="100"
                              src={base + "reference/" + ref}
                            />
                            <button
                              className="btn"
                              onClick={() =>
                                void run(() =>
                                  edit.mutateAsync({
                                    ...target,
                                    change: {
                                      type: "remove",
                                      personId: p.id,
                                      referenceId: ref,
                                    },
                                  }),
                                )
                              }
                            >
                              Remove reference
                            </button>
                            <details>
                              <summary>Replace image</summary>
                              {reference(p, ref)}
                            </details>
                          </div>
                        ))}
                        {p.referenceIds.length < 5 && reference(p)}
                      </details>
                    ))}
                    {board.people.length < 10 && reference()}
                  </fieldset>
                </fieldset>
              ) : (
                style &&
                !illustrated && (
                  <p className="note">
                    People are drawn only in Illustrated memories videos.
                  </p>
                )
              )}
              {nextButton("people")}
            </>,
          )}

          {board &&
            enabled &&
            panel(
              "scenes",
              scene
                ? "Scene " +
                    sceneNumber +
                    " · " +
                    seconds(scene.startMs) +
                    "–" +
                    seconds(scene.endMs) +
                    " s"
                : "Scenes",
              <>
                <p className="note">
                  Choose a scene under the preview to look at it.
                </p>
                <fieldset
                  key={video!.id + video!.revision}
                  disabled={busy || !!active}
                >
                  {board.scenes.map((s, i) => (
                    <fieldset
                      key={s.id}
                      hidden={s.id !== scene?.id}
                      disabled={!!dirty && dirty !== s.id}
                    >
                      <legend>
                        Scene {i + 1} · {seconds(s.startMs)}–{seconds(s.endMs)}{" "}
                        s
                      </legend>
                      {s.direction && (
                        <p className="note">
                          {s.direction.motion.replace("-", " ")} ·{" "}
                          {s.direction.transition === "fade"
                            ? "Fade in"
                            : "Cut"}
                        </p>
                      )}
                      <p className="note">{sceneText(s)}</p>
                      <form
                        onChange={() => setDirty(s.id)}
                        onReset={() => setDirty(undefined)}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const fields = new FormData(e.currentTarget);
                          void run(() =>
                            edit.mutateAsync({
                              ...target,
                              change: {
                                type: "scene",
                                id: s.id,
                                description: fields.get(
                                  "description",
                                ) as string,
                                personIds: fields.getAll("people").map(String),
                                crop: fields.has("x")
                                  ? {
                                      x: Number(fields.get("x")),
                                      y: Number(fields.get("y")),
                                    }
                                  : undefined,
                              },
                            }),
                          );
                        }}
                      >
                        <label>
                          Scene description
                          <textarea
                            required
                            maxLength={2000}
                            name="description"
                            defaultValue={s.description}
                          />
                        </label>
                        {board.people.map((p) => (
                          <label key={p.id}>
                            <input
                              type="checkbox"
                              name="people"
                              value={p.id}
                              defaultChecked={s.personIds.includes(p.id)}
                            />{" "}
                            Include {p.label}
                          </label>
                        ))}
                        {((style === "scrapbook" &&
                          video!.settings.aspect === "portrait") ||
                          (illustrated &&
                            video!.settings.templateVersion === "2")) &&
                          s.assetIds.length > 0 &&
                          (["x", "y"] as const).map((axis) => (
                            <label key={axis}>
                              {axis === "x" ? "Horizontal" : "Vertical"} crop{" "}
                              <input
                                type="range"
                                min="0"
                                max="100"
                                name={axis}
                                defaultValue={s.crop?.[axis] ?? 50}
                              />
                            </label>
                          ))}
                        {illustrated && s.assetIds.length > 0 && (
                          <p className="note">
                            Changing the description or people clears this
                            picture until you illustrate it again.
                          </p>
                        )}
                        {dirty === s.id && (
                          <>
                            <button className="btn">Save scene</button>
                            <button type="reset" className="btn">
                              Discard edits
                            </button>
                          </>
                        )}
                      </form>
                      {illustrated && (
                        <button
                          className="btn"
                          disabled={!!dirty}
                          onClick={() => void begin("generate", s.id)}
                        >
                          {s.assetIds.length ? "Regenerate" : "Illustrate"}{" "}
                          scene {i + 1}
                        </button>
                      )}
                      {imageStatus(s.id)}
                      {illustrated && !unlimitedImages && (
                        <p className="note">Up to 4 tries per scene.</p>
                      )}
                      {style === "scrapbook" && (
                        <>
                          <label>
                            Scene photo{" "}
                            <input
                              type="file"
                              accept={accept}
                              disabled={!!dirty}
                              onChange={(e) =>
                                upload(e.target.files?.[0], "photo", s.id)
                              }
                            />
                          </label>
                          {i > 0 && (
                            <button
                              className="btn"
                              disabled={!!dirty}
                              onClick={() =>
                                void run(() =>
                                  edit.mutateAsync({
                                    ...target,
                                    change: {
                                      type: "swap",
                                      id: s.id,
                                      other: board.scenes[i - 1]!.id,
                                    },
                                  }),
                                )
                              }
                            >
                              Swap with previous photo
                            </button>
                          )}
                        </>
                      )}
                    </fieldset>
                  ))}
                </fieldset>
                {nextButton("scenes")}
              </>,
            )}

          {board &&
            enabled &&
            illustrated &&
            panel(
              "illustrate",
              "Illustrate",
              <fieldset
                key={video!.id + video!.revision}
                disabled={busy || !!active}
              >
                <p className="note">
                  Nothing is drawn until you choose. {count - missing} of{" "}
                  {count} scenes have a picture.
                </p>
                <StoryDescriptions
                  board={board}
                  target={target}
                  initial={video!.settings.creativeDirection}
                  disabled={!!dirty}
                  onReview={(review) =>
                    setDirty(review ? "descriptions" : undefined)
                  }
                  onSave={(scenes) =>
                    void run(() =>
                      edit.mutateAsync({
                        ...target,
                        change: { type: "descriptions", scenes },
                      }),
                    )
                  }
                />
                {missing > 0 && !active && (
                  <div className="story-batch">
                    {jobs[0]?.idempotencyKey?.startsWith("batch.") &&
                      jobs[0].state === "succeeded" &&
                      jobs[0].revision + 1 === video!.revision && (
                        <p role="status">
                          Some illustrations could not be generated. Finished
                          scenes are saved. Check the remaining scenes before
                          retrying.
                        </p>
                      )}
                    <p className="note">
                      Up to three at a time. Each group is saved together.
                      Cancelling stops future groups. OpenAI may charge for
                      requests already sent.
                    </p>
                    <button
                      type="button"
                      className="btn primary story-main"
                      disabled={!!dirty}
                      onClick={() => {
                        if (
                          confirm(
                            "Generate " +
                              missing +
                              " missing " +
                              (missing === 1
                                ? "illustration"
                                : "illustrations") +
                              " with OpenAI? Each uses one image request and sends that scene’s description and assigned reference images. Existing images stay unchanged.",
                          )
                        )
                          void begin("generate");
                      }}
                    >
                      {missing === board.scenes.length
                        ? "Illustrate all scenes"
                        : "Illustrate missing scenes"}{" "}
                      ({missing})
                    </button>
                    {imageStatus("batch")}
                  </div>
                )}
                {!missing && nextButton("illustrate")}
              </fieldset>,
            )}

          {board &&
            enabled &&
            panel(
              "captions",
              "Captions",
              <>
                {board.reviewCaptions ? (
                  <p role="status">
                    Check the caption wording and timing against the recording
                    before exporting. Your saved memo is unchanged.
                  </p>
                ) : (
                  <p className="note">
                    Timed from your original recording. Your saved memo is
                    unchanged.
                  </p>
                )}
                <ol className="story-captions">
                  {board.captions.map((c, i) => (
                    <li key={i}>
                      <span className="mono">{seconds(c.startMs)} s</span>
                      <span dir="auto">{c.text}</span>
                    </li>
                  ))}
                </ol>
                {board.reviewCaptions && captionCheck(false)}
                {style === "caption-story" && (
                  <fieldset
                    disabled={
                      busy || !!active || (!!dirty && dirty !== "appearance")
                    }
                  >
                    <legend>Caption appearance</legend>
                    <CaptionChoices
                      key={video!.id + video!.revision}
                      board={board}
                      onDirty={(changed) => {
                        setDirty(changed ? "appearance" : undefined);
                        if (changed) setPreview(false);
                      }}
                      onSave={(appearance) =>
                        void run(() =>
                          edit.mutateAsync({
                            ...target,
                            change: { type: "appearance", appearance },
                          }),
                        )
                      }
                    />
                  </fieldset>
                )}
                {nextButton("captions")}
              </>,
            )}

          {video &&
            panel(
              "export",
              exported ? "Video ready · Version " + video.revision : "Export",
              <>
                {board && enabled && complete && (
                  <fieldset
                    className="story-export"
                    key={video.id + video.revision}
                    disabled={busy || !!active || !!dirty}
                  >
                    {audioUrl && (
                      <button
                        type="button"
                        className="btn"
                        aria-pressed={preview}
                        onClick={() => setPreview(!preview)}
                      >
                        {preview ? "Close preview" : "Preview with captions"}
                      </button>
                    )}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void begin(
                          "render",
                          undefined,
                          new FormData(e.currentTarget).has("reviewedCaptions")
                            ? true
                            : undefined,
                        );
                      }}
                    >
                      {board.reviewCaptions && captionCheck(true)}
                      {board.people.length > 0 && (
                        <label>
                          <input type="checkbox" required /> I reviewed the
                          illustrated likenesses.
                        </label>
                      )}
                      <button className="btn primary story-main">
                        Export MP4
                      </button>
                    </form>
                  </fieldset>
                )}
                {board && enabled && !complete && (
                  <>
                    <p className="note">
                      Every scene needs a{" "}
                      {style === "scrapbook" ? "photo" : "picture"} before you
                      can make the video.
                    </p>
                    {!lock && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          go(illustrated ? "illustrate" : "scenes")
                        }
                      >
                        Go to {illustrated ? "Illustrate" : "Scenes"}
                      </button>
                    )}
                  </>
                )}
                {jobs
                  .filter((j) => j.output)
                  .map((j) => (
                    <details key={j.id} open={j.revision === video.revision}>
                      <summary>
                        {j.revision === video.revision
                          ? "Video ready"
                          : "Earlier export"}{" "}
                        · Version {j.revision}
                      </summary>
                      <video
                        aria-label={"Export version " + j.revision}
                        controls
                        playsInline
                        preload="none"
                        src={base + "video/" + j.id}
                      />
                      <a
                        className="btn"
                        download
                        href={base + "video/" + j.id + "?download"}
                      >
                        Download MP4
                      </a>
                      {state.data?.links.find((l) => l.job === j.id)
                        ? state.data.links
                            .filter((l) => l.job === j.id)
                            .map((l) => (
                              <div key={l.token}>
                                <label>
                                  Anyone with this link can download this
                                  version
                                  {l.expires
                                    ? " until " +
                                      new Date(l.expires).toLocaleString()
                                    : " until you revoke it"}
                                  .
                                  <input
                                    readOnly
                                    onFocus={(e) => e.target.select()}
                                    value={
                                      new URL(
                                        "/api/story/share/" + l.token,
                                        window.location.origin,
                                      ).href
                                    }
                                  />
                                </label>
                                <p>
                                  Revoking stops new requests. Saved copies
                                  cannot be recalled.
                                </p>
                                <button
                                  className="btn"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(() => revoke.mutateAsync(j.id))
                                  }
                                >
                                  Revoke link
                                </button>
                              </div>
                            ))
                        : enabled && (
                            <details>
                              <summary>Share this export</summary>
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const days = Number(
                                    new FormData(e.currentTarget).get("days"),
                                  ) as 1 | 7 | 30 | 0;
                                  void run(() =>
                                    share.mutateAsync({
                                      job: j.id,
                                      days: days || null,
                                      confirmed: true,
                                    }),
                                  );
                                }}
                              >
                                <label>
                                  Link expires{" "}
                                  <select name="days" defaultValue="7">
                                    <option value="1">After 1 day</option>
                                    <option value="7">After 7 days</option>
                                    <option value="30">After 30 days</option>
                                    <option value="0">When I revoke it</option>
                                  </select>
                                </label>
                                <label>
                                  <input required type="checkbox" /> Anyone with
                                  this link can hear the original voice and see
                                  the selected visuals. Downloaded copies cannot
                                  be revoked.
                                </label>
                                <button className="btn" disabled={busy}>
                                  Create video link
                                </button>
                              </form>
                            </details>
                          )}
                    </details>
                  ))}
                <button
                  className="btn danger"
                  disabled={busy || !!dirty}
                  onClick={() => {
                    if (
                      confirm(
                        "Delete this video, all exports and uploaded photos? Shared links will stop working.",
                      )
                    )
                      void run(async () => {
                        await remove.mutateAsync(video.id);
                        switchTo();
                      });
                  }}
                >
                  Delete video
                </button>
              </>,
            )}
        </div>
      </div>
    </section>
  );
}
