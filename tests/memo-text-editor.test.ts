// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  suggest: vi.fn(),
  invalidate: vi.fn(),
  saveSuccess: undefined as undefined | (() => Promise<void>),
  suggestSuccess: undefined as
    undefined | ((result: { text: string }, input: { text: string }) => void),
}));
vi.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      memos: Object.fromEntries(
        ["byId", "list", "digest", "shared"].map((key) => [
          key,
          { invalidate: mocks.invalidate },
        ]),
      ),
    }),
    memos: {
      updateText: {
        useMutation: (options: { onSuccess: () => Promise<void> }) => {
          mocks.saveSuccess = options.onSuccess;
          return { mutate: mocks.save, reset: vi.fn(), isPending: false };
        },
      },
      correctSpelling: {
        useMutation: (options: { onSuccess: typeof mocks.suggestSuccess }) => {
          mocks.suggestSuccess = options.onSuccess;
          return { mutate: mocks.suggest, reset: vi.fn(), isPending: false };
        },
      },
    },
  },
}));
import { MemoTextEditor } from "../src/components/memo-text-editor";
let root: Root;
let container: HTMLDivElement;
beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(MemoTextEditor, {
        id: "memo",
        field: "summary",
        text: "Helo world",
      }),
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === label,
  )!;
  expect(button).toBeDefined();
  await act(async () => button.click());
}
it("previews AI corrections, supports undo, and only persists on save", async () => {
  await click("Correct summary");
  expect(
    container.querySelector("textarea")?.spellcheck ??
      container.querySelector("textarea")?.getAttribute("spellcheck"),
  ).toBeTruthy();
  await click("Check spelling");
  expect(mocks.suggest).toHaveBeenCalledWith({
    id: "memo",
    text: "Helo world",
  });
  await act(async () =>
    mocks.suggestSuccess!({ text: "Hello world" }, { text: "Helo world" }),
  );
  expect(container.querySelector("textarea")?.value).toBe("Hello world");
  expect(mocks.save).not.toHaveBeenCalled();
  await click("Undo spelling suggestion");
  expect(container.querySelector("textarea")?.value).toBe("Helo world");
  await act(async () =>
    mocks.suggestSuccess!({ text: "Hello world" }, { text: "Helo world" }),
  );
  await click("Save corrections");
  expect(mocks.save).toHaveBeenCalledWith({
    id: "memo",
    field: "summary",
    original: "Helo world",
    text: "Hello world",
    applyThroughout: true,
  });
  await act(async () => mocks.saveSuccess!());
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).toContain("Corrections saved.");
});
it("cancels without saving and restores persisted text on reopening", async () => {
  await click("Correct summary");
  await act(async () =>
    mocks.suggestSuccess!({ text: "Hello world" }, { text: "Helo world" }),
  );
  await click("Cancel");
  expect(mocks.save).not.toHaveBeenCalled();
  await click("Correct summary");
  expect(container.querySelector("textarea")?.value).toBe("Helo world");
});

it("shows detected replacements and allows saving only the selected field", async () => {
  await click("Correct summary");
  await act(async () =>
    mocks.suggestSuccess!({ text: "Hello world" }, { text: "Helo world" }),
  );
  expect(
    container.querySelector('[aria-label="Word corrections"]')?.textContent,
  ).toContain("Helo → Hello");
  const checkbox = container.querySelector<HTMLInputElement>(
    'input[type="checkbox"]',
  )!;
  expect(checkbox.checked).toBe(true);
  await act(async () => checkbox.click());
  await click("Save corrections");
  expect(mocks.save).toHaveBeenCalledWith({
    id: "memo",
    field: "summary",
    original: "Helo world",
    text: "Hello world",
    applyThroughout: false,
  });
});
