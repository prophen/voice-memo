"use client";
import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { template, projectTimeline } from "../../renderer/template.mjs";
import type { z } from "zod";
import type { project } from "~/lib/story-video";
import type { Board } from "~/lib/story-people";

export function syncStoryPreview(
  media: EventTarget &
    Pick<HTMLMediaElement, "currentTime" | "paused"> &
    Partial<Pick<HTMLMediaElement, "pause">>,
  preview: EventTarget & Pick<HTMLIFrameElement, "contentWindow">,
  part?: { start: number; end: number },
) {
  // The frame can load after playback begins, and browsers can suspend animation
  // frames while the recording keeps playing. Always use the media clock.
  // For part of a longer recording, keep playback inside that part and send
  // the frame its time from the part's start.
  const events = ["play", "timeupdate", "seeking", "seeked", "pause", "ended"];
  let raf: number | undefined;
  function update() {
    if (part) {
      if (media.currentTime < part.start) media.currentTime = part.start;
      if (media.currentTime >= part.end) {
        media.currentTime = part.end;
        if (!media.paused) media.pause?.();
      }
    }
    preview.contentWindow?.postMessage(
      media.currentTime - (part?.start ?? 0),
      "*",
    );
    if (raf !== undefined) cancelAnimationFrame(raf);
    raf = media.paused ? undefined : requestAnimationFrame(update);
  }
  for (const event of events) media.addEventListener(event, update);
  preview.addEventListener("load", update);
  update();
  return () => {
    if (raf !== undefined) cancelAnimationFrame(raf);
    for (const event of events) media.removeEventListener(event, update);
    preview.removeEventListener("load", update);
  };
}

function loadVisual(path: string, signal: AbortSignal) {
  return fetch(path, { signal, cache: "no-store" }).then(async (response) => {
    if (!response.ok || response.headers.get("content-type") !== "image/jpeg")
      throw Error("Missing visual");
    const blob = await response.blob();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === "string"
          ? resolve(reader.result)
          : reject(Error("Invalid image"));
      reader.onerror = () => reject(Error("Invalid image"));
      reader.readAsDataURL(blob);
    });
  });
}
export function StoryPreview({
  video,
  board,
  audioUrl,
}: {
  video: z.infer<typeof project>;
  board: Board;
  audioUrl: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const track = useMemo(
    () => projectTimeline(video.settings, board),
    [video.settings, board],
  );
  const start =
    track.audioStartMs === undefined ? undefined : track.audioStartMs / 1000;
  const duration = track.durationMs / 1000;
  const { data: html, error } = useQuery({
    queryKey: ["storyPreview", video.id, video.revision],
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const images: Record<string, string> = {};
      for (const { image } of track.scenes)
        if (image && !images[image])
          images[image] = await loadVisual(
            "/api/story/" + video.id + "/visual/" + image,
            signal,
          );
      return template(track, images);
    },
  });
  useEffect(() => {
    const media = audio.current;
    const preview = frame.current;
    if (!media || !preview) return;
    return syncStoryPreview(
      media,
      preview,
      start === undefined ? undefined : { start, end: start + duration },
    );
  }, [html, start, duration]);
  if (error)
    return (
      <p role="alert">
        A scene image could not be loaded. Check your images before exporting.
      </p>
    );
  if (!html) return <p role="status">Loading preview…</p>;
  return (
    <div>
      <iframe
        sandbox="allow-scripts"
        ref={frame}
        title="Story video preview"
        srcDoc={html}
        style={{
          display: "block",
          width: "100%",
          border: 0,
          margin: "auto",
          maxWidth: track.aspect === "portrait" ? 320 : 720,
          aspectRatio: track.aspect === "portrait" ? "9/16" : "16/9",
        }}
      />
      <audio
        ref={audio}
        style={{ width: "100%" }}
        controls
        preload="metadata"
        src={
          start === undefined
            ? audioUrl
            : audioUrl + "#t=" + start + "," + (start + duration)
        }
        aria-label={
          start === undefined
            ? "Preview original recording"
            : "Preview the chosen part of the original recording"
        }
      />
    </div>
  );
}
