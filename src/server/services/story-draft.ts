import "server-only";
import { clipCaptions, settings, storyboard } from "~/lib/story-video";
import type { Board } from "~/lib/story-people";
import { query } from "../db";
import { alignment } from "./story-alignment";
import { storyVideos } from "./story-videos";

// A local draft uses measured speech boundaries only. Prefer long pauses and
// sentence endings near the target duration, leaving room for the last scene.
export function draftFromCaptions(
  source: Pick<Board, "captions" | "durationMs" | "reviewCaptions">,
) {
  const { captions, durationMs } = source;
  const count = Math.max(
    1,
    Math.min(12, captions.length, Math.round(durationMs / 7000)),
  );
  const target = durationMs / count;
  const starts = [0];
  for (let cut = 1; cut < count; cut++) {
    let best = -1,
      score = Infinity;
    const previous = starts.at(-1)!;
    const startMs = previous === 0 ? 0 : captions[previous]!.startMs;
    for (let i = previous + 1; i < captions.length; i++) {
      const before = captions[i - 1]!,
        at = captions[i]!.startMs;
      if (at - startMs < target / 2 || durationMs - at < target / 2) continue;
      const distance = Math.abs(at - target * cut);
      if (distance > target / 2) continue;
      const cost =
        distance -
        Math.min(2000, at - before.endMs) -
        (/[.!?。！？]$/u.test(before.text) ? 700 : 0);
      if (cost < score) {
        score = cost;
        best = i;
      }
    }
    if (best !== -1) starts.push(best);
  }
  const scenes = starts.map((first, i) => {
    const next = starts[i + 1];
    const pause = first
      ? captions[first]!.startMs - captions[first - 1]!.endMs
      : 0;
    return {
      id: crypto.randomUUID(),
      startMs: first ? captions[first]!.startMs : 0,
      endMs: next === undefined ? durationMs : captions[next]!.startMs,
      description: captions
        .slice(first, next)
        .map((c) => c.text)
        .join(" ")
        .slice(0, 2000),
      assetIds: [],
      personIds: [],
      direction: {
        motion: i % 2 ? "pull-back" : "push-in",
        transition: pause >= 700 ? "fade" : "cut",
      },
    };
  });
  return storyboard.parse({
    version: 1,
    scenes,
    captions,
    durationMs,
    people: [],
    reviewCaptions: source.reviewCaptions,
  });
}

export async function recoverableTiming(owner: string, project: string) {
  const [row] = await query<{ alignment_json: string; settings_json: string }>(
    `SELECT a.alignment_json,p.settings_json FROM story_projects p
 JOIN story_alignments a ON a.memo_id=p.memo_id AND a.owner_id=p.owner_id AND a.source_revision=p.source_revision
 WHERE p.id=? AND p.owner_id=? AND p.revision=0 AND p.stale=0 AND json_extract(p.settings_json,'$.templateVersion')='2'
 AND (SELECT error_code FROM story_jobs WHERE project_id=p.id AND owner_id=p.owner_id AND phase='plan' ORDER BY rowid DESC LIMIT 1) IN ('unavailable','invalid_output','timeout')
 AND NOT EXISTS(SELECT 1 FROM story_jobs WHERE project_id=p.id AND state IN ('running','queued'))`,
    [project, owner],
  );
  if (!row) return null;
  const timing = alignment.parse(JSON.parse(row.alignment_json));
  const part = settings.parse(JSON.parse(row.settings_json)).clip;
  // No draft when no caption lies fully inside the chosen part.
  if (
    part &&
    !timing.captions.some(
      (c) => c.startMs >= part.startMs && c.endMs <= part.endMs,
    )
  )
    return null;
  return clipCaptions(timing, part);
}

export async function saveCaptionDraft(owner: string, project: string) {
  const timing = await recoverableTiming(owner, project);
  if (!timing) return null;
  return storyVideos(owner).save(project, 0, draftFromCaptions(timing));
}
