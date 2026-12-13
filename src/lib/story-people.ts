import type { storyboard } from "./story-video";
import type { z } from "zod";

export type Board = z.infer<typeof storyboard>;
export function selectedReferences(board: Board, sceneId: string) {
  const scene = board.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error("Unknown scene");
  return scene.personIds.flatMap((id) => {
    const person = board.people.find((p) => p.id === id);
    if (!person?.permissionConfirmed)
      throw new Error("Reference permission required");
    return person.referenceIds;
  });
}

export function changedScenes(
  before: Board,
  after: Board,
  keepIllustrations = false,
) {
  return after.scenes
    .filter((scene) => {
      const old = before.scenes.find((s) => s.id === scene.id);
      return (
        !old ||
        (!keepIllustrations && old.description !== scene.description) ||
        JSON.stringify(selectedReferences(before, scene.id)) !==
          JSON.stringify(selectedReferences(after, scene.id))
      );
    })
    .map((s) => s.id);
}
