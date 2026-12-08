import { diffArrays } from "diff";
import { MAX_MEMO_TEXT } from "./memo-edit";

// Keep apostrophes inside words; never replace "can" inside "can't" or "scan".
const words = /[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}\p{N}_]+)*/gu;
export type WordCorrection = { from: string; to: string };

function wordChanges(original: string, edited: string) {
  const before = original.match(words) ?? [];
  const after = edited.match(words) ?? [];
  // Spelling substitutions normally retain the word count. Position alignment
  // prevents a replacement that happens to equal its neighbour from shifting it.
  if (before.length === after.length) {
    if (before.filter((word, index) => word !== after[index]).length > 100)
      return undefined;
    return before.flatMap(
      (
        word,
        index,
      ): { value: string[]; removed?: boolean; added?: boolean }[] =>
        word === after[index]
          ? [{ value: [word] }]
          : [
              { value: [word], removed: true },
              { value: [after[index]!], added: true },
            ],
    );
  }
  return diffArrays(before, after, { maxEditLength: 200 });
}

function replaceWords(text: string, replacement: (word: string) => string) {
  let length = text.length;
  return text.replace(words, (word) => {
    const next = replacement(word);
    length += next.length - word.length;
    if (length > MAX_MEMO_TEXT)
      throw new RangeError("Corrections would exceed the memo text limit.");
    return next;
  });
}

/** Infer word substitutions, not insertions/deletions or phrase rewrites. */
export function wordCorrections(
  original: string,
  edited: string,
): WordCorrection[] {
  const changes = wordChanges(original, edited);
  if (!changes) return [];
  const candidates = new Map<string, WordCorrection>();
  const ambiguous = new Set<string>();
  for (let index = 0; index < changes.length; index++) {
    const removed = changes[index];
    const added = changes[index + 1];
    if (
      !removed?.removed ||
      !added?.added ||
      removed.value.length !== added.value.length
    )
      continue;
    for (let word = 0; word < removed.value.length; word++) {
      const from = removed.value[word]!;
      const to = added.value[word]!;
      const key = from.toLowerCase();
      const previous = candidates.get(key);
      if (previous && previous.to.toLowerCase() !== to.toLowerCase())
        ambiguous.add(key);
      else candidates.set(key, { from, to });
    }
  }
  return [...candidates.entries()]
    .filter(([key]) => !ambiguous.has(key))
    .map(([, correction]) => correction);
}

export function applyWordCorrections(
  text: string,
  corrections: WordCorrection[],
) {
  if (!corrections.length) return text;
  const lookup = new Map(
    corrections.map((correction) => [
      correction.from.toLowerCase(),
      correction,
    ]),
  );
  // A single pass prevents a -> b, b -> c from cascading a into c.
  return replaceWords(text, (word) => {
    const correction = lookup.get(word.toLowerCase());
    if (!correction) return word;
    if (word === correction.from) return correction.to;
    if (word === word.toUpperCase()) return correction.to.toUpperCase();
    if (word === word.toLowerCase()) {
      // Preserve deliberately corrected proper-name capitalization.
      return correction.from === correction.from.toLowerCase()
        ? correction.to
        : correction.to.toLowerCase();
    }
    if (word === word[0]!.toUpperCase() + word.slice(1).toLowerCase())
      return correction.to[0]!.toUpperCase() + correction.to.slice(1);
    return word; // Don't guess at unrelated mixed-case identifiers.
  });
}

/** Correct remaining occurrences without rewriting words the user just edited. */
export function correctEditedText(
  original: string,
  edited: string,
  corrections: WordCorrection[],
) {
  if (!corrections.length) return edited;
  const changes = wordChanges(original, edited);
  if (!changes) return edited;
  const added = changes.flatMap((change) =>
    change.removed ? [] : change.value.map(() => !!change.added),
  );
  let index = 0;
  return replaceWords(edited, (word) =>
    added[index++] ? word : applyWordCorrections(word, corrections),
  );
}
