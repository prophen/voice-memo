import { beforeEach, expect, it, vi } from "vitest";
import { transform } from "../src/server/openai";

const create = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));
vi.mock("~/lib/config", () => ({ requiredEnv: () => "test" }));

beforeEach(() => create.mockReset());

function respond(content: string, finish_reason = "stop") {
  create.mockResolvedValue({
    choices: [{ message: { content }, finish_reason }],
  });
}

it("keeps a complete 280-code-point post, including emoji", async () => {
  const draft = "🚂".repeat(279) + "!";
  respond(JSON.stringify({ draft, short: "All aboard!" }));
  expect(await transform("Railway memo", "x_post")).toBe(draft);
});

it("uses a whole shorter version instead of clipping the railway draft", async () => {
  const draft =
    "A railway update. ".padEnd(274, "x") + "Tomorrow we lay spare track.";
  const short = "Tomorrow we lay spare track.";
  respond(JSON.stringify({ draft, short }));
  expect(await transform("Railway memo", "x_post")).toBe(short);
  expect(create).toHaveBeenCalledTimes(1);
});

it("rejects the result rather than saving a fragment when neither version fits", async () => {
  const draft = "a".repeat(281);
  respond(JSON.stringify({ draft, short: draft }));
  await expect(transform("Railway memo", "x_post")).rejects.toThrow("limit");
});

it("rejects interrupted completions", async () => {
  respond(JSON.stringify({ draft: "Tomorr" }), "length");
  await expect(transform("Railway memo", "x_post")).rejects.toThrow(
    "Incomplete",
  );
});

it.each(["todo", "blog_outline"] as const)(
  "keeps %s as unrestricted plain text",
  async (kind) => {
    const content = "A long line of text. ".repeat(20).trim();
    respond(content);
    expect(await transform("Railway memo", kind)).toBe(content);
  },
);
