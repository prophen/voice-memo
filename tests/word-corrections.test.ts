import { expect, it } from "vitest";
import {
  wordCorrections,
  applyWordCorrections,
  correctEditedText,
} from "../src/lib/word-corrections";

it("finds multiple manual or AI word corrections despite punctuation edits", () => {
  expect(
    wordCorrections("Helo wrld! Meet Jon.", "Hello world. Meet John."),
  ).toEqual([
    { from: "Helo", to: "Hello" },
    { from: "wrld", to: "world" },
    { from: "Jon", to: "John" },
  ]);
});
it("uses whole Unicode words and preserves case variants", () => {
  const corrections = wordCorrections("Helo café", "Hello cafe");
  expect(
    applyWordCorrections(
      "Helo helo HELO chelo helo-tag café décafé",
      corrections,
    ),
  ).toBe("Hello hello HELLO chelo hello-tag cafe décafé");
  expect(
    applyWordCorrections("can can't scan", [{ from: "can", to: "cane" }]),
  ).toBe("cane can't scan");
});
it("preserves deliberate proper-name capitalization", () => {
  expect(
    applyWordCorrections("nikema NIKEMA Nikema", [
      { from: "nikema", to: "Nikema" },
    ]),
  ).toBe("Nikema NIKEMA Nikema");
});
it("does not cascade replacement chains or rewrite already edited words", () => {
  const corrections = [
    { from: "cat", to: "dog" },
    { from: "dog", to: "fox" },
  ];
  expect(applyWordCorrections("cat dog", corrections)).toBe("dog fox");
  expect(
    correctEditedText("cat dog and cat", "dog fox and cat", corrections),
  ).toBe("dog fox and dog");
});
it("skips conflicting replacements, insertions, deletions and large rewrites", () => {
  expect(
    wordCorrections("Jon came. Jon left.", "John came. Joan left."),
  ).toEqual([]);
  expect(wordCorrections("hello world", "hello beautiful world")).toEqual([]);
  expect(wordCorrections("hello beautiful world", "hello world")).toEqual([]);
  expect(wordCorrections("a ".repeat(500), "b ".repeat(500))).toEqual([]);
});
it("propagates a partial correction to repeated occurrences in the edited field", () => {
  const original = "Helo there. Helo again.";
  const edited = "Hello there. Helo again.";
  expect(
    correctEditedText(original, edited, wordCorrections(original, edited)),
  ).toBe("Hello there. Hello again.");
});

it("rejects expansion beyond the memo size limit before building a huge string", () => {
  expect(() =>
    applyWordCorrections("a ".repeat(40_000), [{ from: "a", to: "longer" }]),
  ).toThrow(RangeError);
});
