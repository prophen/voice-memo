import type { Board } from "../src/lib/story-people";
import type { settings } from "../src/lib/story-video";
import type { z } from "zod";
export type Timeline = {
  version: string;
  skillVersion: string;
  aspect: "portrait" | "landscape";
  style: z.infer<typeof settings>["style"];
  appearance?: Board["appearance"];
  durationMs: number;
  /** Start of this video in a longer original recording. */
  audioStartMs?: number;
  captions: Board["captions"];
  scenes: {
    id: string;
    startMs: number;
    endMs: number;
    direction?: Board["scenes"][number]["direction"];
    image: string | null;
    x: number;
    y: number;
  }[];
};
export function projectTimeline(
  config: z.infer<typeof settings>,
  board: Board,
): Timeline;
export function template(
  raw: Timeline,
  preview?: Record<string, string>,
): string;
