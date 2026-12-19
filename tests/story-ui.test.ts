import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { StoryVideo } from "~/components/story-video";
const state = vi.hoisted((): { data: unknown } => ({ data: null }));
vi.mock("~/trpc/react", () => {
  const mutation = { useMutation: () => ({}) };
  return {
    api: {
      useUtils: () => ({}),
      stories: {
        state: { useQuery: () => state },
        share: mutation,
        revoke: mutation,
        create: mutation,
        draft: mutation,
        improve: mutation,
        start: mutation,
        edit: mutation,
        remove: mutation,
        cancel: mutation,
      },
    },
  };
});
const render = () =>
  renderToStaticMarkup(
    createElement(StoryVideo, { memoId: "memo", audioUrl: "/audio" }),
  );
it("shows private review, pending work and previous exports without offering an incomplete export", () => {
  expect(render()).toBe("");
  const video = {
    id: "id",
    revision: 2,
    settings: { style: "illustrated-memories", aspect: "portrait" },
  };
  const scene = {
    id: "first",
    description: "Garden",
    startMs: 0,
    endMs: 1000,
    assetIds: [] as string[],
    personIds: [],
  };
  const data = {
    video,
    ids: ["id"],
    links: [],
    enabled: true,
    board: { people: [], scenes: [scene], captions: [] },
    jobs: [{ revision: 1, output: {}, state: "succeeded", id: "old" }],
  };
  state.data = data;
  expect(render()).toContain("Earlier export");
  expect(render()).toContain("Improve descriptions");
  expect(render()).toContain("Cinematic");
  expect(render()).toContain("Cartoon · expressive 2D");
  state.data = {
    ...data,
    video: {
      ...video,
      settings: { ...video.settings, illustrationStyle: "cartoon" },
    },
    board: {
      ...data.board,
      people: [{ id: "actor", label: "Alex", referenceIds: ["ref"] }],
    },
  };
  expect(render()).toContain("Include Alex in all unillustrated scenes");
  expect(render()).toContain("For a consistent avatar");
  state.data = data;
  expect(render()).not.toContain("Export MP4");
  expect(render()).toContain("I have permission");
  expect(render()).toContain("Illustrate all scenes");
  state.data = {
    ...data,
    jobs: [
      {
        phase: "generate",
        state: "running",
        revision: 2,
        idempotencyKey: "batch.4.synthetic",
      },
    ],
  };
  expect(render()).toContain("3 of 4 saved");
  expect(render()).not.toContain("Illustrate all scenes");
  state.data = data;
  scene.assetIds.push("photo");
  expect(render()).not.toContain("Illustrate all scenes");
  expect(render()).toContain("Export MP4");
  state.data = {
    ...data,
    jobs: [{ phase: "render", state: "queued", revision: 2 }],
  };
  expect(render()).toContain("Exporting video");
  expect(render()).toContain("Cancel");
  state.data = {
    ...data,
    progress: 42,
    jobs: [{ phase: "render", state: "running", revision: 2 }],
  };
  expect(render()).toContain("Exporting MP4 · 42%");
});

it("offers font and color controls only on Caption Story boards", () => {
  const data = {
    video: {
      id: "v",
      revision: 1,
      settings: { style: "caption-story", aspect: "portrait" },
    },
    enabled: true,
    ids: ["v"],
    jobs: [],
    links: [],
    board: {
      scenes: [],
      captions: [{ text: "A first line", startMs: 0, endMs: 1000 }],
      people: [],
      appearance: { font: "Serif", palette: "Paper" },
    },
  };
  state.data = data;
  expect(render()).toContain("Caption font");
  expect(render()).toContain("Color palette");
  expect(render()).toContain("DejaVu Serif");
  expect(render()).toContain("A first line");
  expect(render()).toContain(">1 line<");
  data.board.captions.push({ text: "Next", startMs: 1000, endMs: 2000 });
  expect(render()).toContain(">2 lines<");
  data.video.settings.style = "scrapbook";
  expect(render()).not.toContain("Caption font");
  state.data = null;
});

it("offers all three avatar creation paths and only lists unused sheets for cartoon projects", () => {
  const data = {
    enabled: true,
    video: {
      id: "v",
      settings: {
        style: "illustrated-memories",
        illustrationStyle: "cartoon",
        aspect: "portrait",
      },
      revision: 1,
    },
    jobs: [],
    ids: ["v"],
    links: [],
    avatars: [
      { id: "one", label: "Alex" },
      { id: "two", label: "Jo" },
    ],
    board: {
      people: [{ id: "one", label: "Alex", referenceIds: ["ref"] }],
      captions: [],
      scenes: [],
    },
  };
  state.data = data;
  const markup = render();
  expect(markup).toContain("Generate cartoon sheet");
  expect(markup).toContain("Text description");
  expect(markup).toContain("Existing character sheet");
  expect(markup).toContain("Add Jo from My Avatars");
  expect(markup).not.toContain("Add Alex from My Avatars");
  state.data = {
    ...data,
    video: {
      ...data.video,
      settings: { style: "illustrated-memories", aspect: "portrait" },
    },
  };
  expect(render()).not.toContain("Add Jo from My Avatars");
  state.data = null;
});

it("shows a failed image request beside its scene and reflects the current account allowance", () => {
  const data = {
    enabled: true,
    unlimitedImages: false,
    ids: ["v"],
    links: [],
    video: {
      id: "v",
      revision: 1,
      settings: { style: "illustrated-memories", aspect: "portrait" },
    },
    jobs: [
      {
        phase: "generate",
        state: "failed",
        revision: 1,
        idempotencyKey: "s.request",
        error: "budget_exceeded",
      },
    ],
    board: {
      people: [],
      captions: [],
      scenes: [
        {
          id: "s",
          description: "Garden",
          assetIds: [],
          personIds: [],
          startMs: 0,
          endMs: 1000,
        },
      ],
    },
  };
  state.data = data;
  expect(render()).toContain(
    'Illustrate scene 1</button><p role="alert">Image limit reached',
  );
  data.unlimitedImages = true;
  expect(render()).toContain("Unlimited image generations for your account");
  expect(render()).not.toContain("30 daily images");
  state.data = null;
});

const tab = (html: string, step: string) =>
  html.match(
    new RegExp(`<button[^>]*role="tab"[^>]*tab-${step}"[^>]*>`),
  )?.[0] ?? "";
const panel = (html: string, step: string) =>
  html.match(
    new RegExp(`<div role="tabpanel"[^>]*panel-${step}"[^>]*>`),
  )?.[0] ?? "";
const shown = (html: string, step: string) =>
  tab(html, step).includes('aria-selected="true"') &&
  !panel(html, step).includes("hidden");

it("splits creation into six steps and opens the first one still to do", () => {
  const scene = (id: string, assetIds: string[]) => ({
    id,
    description: "Garden",
    startMs: 0,
    endMs: 1000,
    assetIds,
    personIds: [],
  });
  const data = {
    enabled: true,
    ids: ["v"],
    links: [],
    jobs: [] as unknown[],
    video: {
      id: "v",
      revision: 1,
      settings: { style: "illustrated-memories", aspect: "portrait" },
    },
    board: {
      people: [],
      captions: [{ text: "A line", startMs: 0, endMs: 1000 }],
      scenes: [scene("a", ["img"]), scene("b", [])],
    } as Record<string, unknown>,
  };
  state.data = data;
  let html = render();
  expect(html).toContain('role="tablist"');
  expect(html).toContain(">1 line<");
  for (const step of [
    "setup",
    "people",
    "scenes",
    "illustrate",
    "captions",
    "export",
  ])
    expect(tab(html, step)).not.toBe("");
  expect(shown(html, "illustrate")).toBe(true);
  expect(shown(html, "setup")).toBe(false);
  expect(panel(html, "setup")).toContain("hidden");
  expect(panel(html, "illustrate")).toContain('tabindex="-1"');
  expect(html).toContain('aria-label="Scene 2, no picture yet"');
  expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="Scene 2/);
  expect(tab(html, "export")).not.toContain("disabled");

  data.board.scenes = [scene("a", ["img"]), scene("b", ["img2"])];
  data.board.reviewCaptions = true;
  html = render();
  expect(shown(html, "captions")).toBe(true);
  expect(
    html.match(/I checked the timed captions against the recording/g),
  ).toHaveLength(2);

  data.board.reviewCaptions = undefined;
  expect(shown(render(), "export")).toBe(true);

  data.jobs = [
    {
      id: "job",
      phase: "generate",
      state: "running",
      revision: 1,
      idempotencyKey: "batch.2.synthetic",
    },
  ];
  data.board.scenes = [scene("a", ["img"]), scene("b", [])];
  html = render();
  expect(shown(html, "illustrate")).toBe(true);
  for (const step of ["setup", "people", "scenes", "captions", "export"])
    expect(tab(html, step)).toContain("disabled");
  expect(html).toContain("Other steps open when this job finishes.");

  data.jobs = [{ id: "r", phase: "render", state: "queued", revision: 1 }];
  data.board.scenes = [scene("a", ["img"]), scene("b", ["img2"])];
  html = render();
  expect(shown(html, "export")).toBe(true);
  expect(tab(html, "illustrate")).toContain("disabled");

  Object.assign(data.video.settings, {
    clip: { startMs: 40000, endMs: 220000 },
  });
  expect(render()).toContain("0:40–3:40 of the recording");
  data.jobs = [
    {
      id: "x",
      phase: "plan",
      state: "failed",
      revision: 1,
      error: "empty_clip",
    },
  ];
  expect(render()).toContain("no speech is fully inside the chosen part");
  data.video.settings.style = "scrapbook";
  data.jobs = [];
  data.board.scenes = [scene("a", [])];
  html = render();
  expect(shown(html, "scenes")).toBe(true);
  expect(tab(html, "illustrate")).toContain("disabled");
  expect(html).toContain("Scene photo");
  state.data = null;
});

it("sets up a new video with labelled choices and a part picker for longer memos", () => {
  state.data = {
    enabled: true,
    ids: [],
    links: [],
    jobs: [],
    video: null,
    board: null,
  };
  const html = render();
  expect(shown(html, "setup")).toBe(true);
  for (const step of ["scenes", "illustrate", "captions", "export"])
    expect(tab(html, step)).toContain("disabled");
  expect(html).toMatch(
    /role="radio" aria-checked="true"[^>]*><strong>Illustrated memories/,
  );
  expect(html).toMatch(/role="radio" aria-checked="false"[^>]*>Cartoon/);
  expect(html).toContain('name="style" value="illustrated-memories"');
  expect(html).toContain('name="aspect" value="portrait"');
  expect(html).toContain("Plan scenes");
  const long = renderToStaticMarkup(
    createElement(StoryVideo, {
      memoId: "memo",
      audioUrl: "/audio",
      durationMs: 250000,
    }),
  );
  expect(long).toContain("This memo is 4:10");
  expect(long).toContain("Choose a part · up to 3:00");
  expect(long).toContain("0:00–3:00 · 3:00");
  expect(long).toContain('name="clipStart" value="0"');
  expect(long).toContain('name="clipEnd" value="180000"');
  expect(long).toContain('aria-valuetext="3:00"');
  expect(long).toContain("Play this part");
  expect(long).toContain("Plan scenes");
  expect(html).not.toContain("Choose a part");
  state.data = null;
});
