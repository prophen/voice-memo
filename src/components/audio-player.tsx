"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import { fixWebmDuration } from "@fix-webm-duration/fix";
import { durationLabel, MAX_AUDIO_BYTES } from "~/lib/memo";

// MediaRecorder's older WebM files lack duration metadata. Repair a playback
// copy only when needed; the saved original remains intact.
export function AudioPlayer({
  src,
  durationMs,
  contentType,
  label,
  onDurationChange,
  onError,
}: {
  src: string;
  durationMs: number;
  contentType: string;
  label: string;
  onDurationChange?: (durationMs: number) => void;
  onError?: () => void;
}) {
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const audio = useRef<HTMLAudioElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [actualDuration, setActualDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const duration = actualDuration || durationMs / 1000;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [repaired, setRepaired] = useState<string | null>(null);
  const attempted = useRef(false);
  const objectUrl = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const errorCallback = useRef(onError);
  useEffect(() => {
    errorCallback.current = onError;
  }, [onError]);
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    timer.current = setTimeout(() => {
      setLoadState("error");
      errorCallback.current?.();
    }, 45000);
    return () => {
      abort.abort();
      if (timer.current) clearTimeout(timer.current);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);
  // Returns true when a repaired copy was swapped in.
  async function repairDuration(audio: HTMLAudioElement, force = false) {
    if (
      !contentType.startsWith("audio/webm") ||
      attempted.current ||
      (!force && Number.isFinite(audio.duration) && audio.duration > 0)
    )
      return false;
    attempted.current = true;
    const signal = controller.current?.signal;
    try {
      const response = await fetch(src, {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
          : AbortSignal.timeout(45000),
      });
      if (!response.ok) return false;
      const blob = await response.blob();
      if (!blob.type.includes("webm") || blob.size > MAX_AUDIO_BYTES)
        return false;
      const fixed = await fixWebmDuration(blob, durationMs, { logger: false });
      if (signal?.aborted || fixed === blob) return false;
      const url = URL.createObjectURL(fixed);
      objectUrl.current = url;
      setRepaired(url);
      return true;
    } catch {
      /* Playback can still use the original and the recorded length. */
      return false;
    }
  }
  return (
    <div className="audio-playback">
      <div className="playback-controls" role="group" aria-label={label}>
        <button
          type="button"
          className="play-btn"
          aria-label={playing ? "Pause" : "Play"}
          disabled={loadState === "error"}
          onClick={() => {
            const element = audio.current;
            if (!element) return;
            if (element.paused)
              void element.play().catch(() => {
                setLoadState("error");
                onError?.();
              });
            else element.pause();
          }}
        >
          {playing ? (
            <Pause size={22} aria-hidden="true" />
          ) : (
            <Play size={22} aria-hidden="true" />
          )}
        </button>
        <input
          type="range"
          aria-label="Playback position"
          aria-valuetext={durationLabel(currentTime * 1000)}
          min={0}
          max={duration}
          step={0.1}
          value={Math.min(currentTime, duration)}
          style={
            {
              "--playback-progress": `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%`,
            } as CSSProperties
          }
          disabled={loadState !== "ready"}
          onChange={(event) => {
            const time = event.currentTarget.valueAsNumber;
            if (audio.current) audio.current.currentTime = time;
            setCurrentTime(time);
          }}
        />
        <span className="playback-time mono dim" aria-hidden="true">
          {durationLabel(currentTime * 1000)} / {durationLabel(duration * 1000)}
        </span>
      </div>
      <details className="native-playback">
        <summary>More audio controls</summary>
        <audio
          ref={audio}
          onTimeUpdate={(event) =>
            setCurrentTime(event.currentTarget.currentTime)
          }
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onDurationChange={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value) && value > 0) {
              setActualDuration(value);
              onDurationChange?.(value * 1000);
            }
          }}
          controls
          preload="auto"
          src={repaired ?? src}
          aria-label={label}
          onLoadedMetadata={(event) => {
            if (timer.current) clearTimeout(timer.current);
            setLoadState("ready");
            void repairDuration(event.currentTarget);
          }}
          onCanPlay={() => {
            if (timer.current) clearTimeout(timer.current);
            setLoadState("ready");
          }}
          onError={(event) => {
            // Safari rejects MediaRecorder WebM that lacks a duration before
            // loadedmetadata fires, so try the repaired copy once first.
            const element = event.currentTarget;
            if (!repaired && !attempted.current) {
              void repairDuration(element, true).then((swapped) => {
                if (swapped) return;
                if (timer.current) clearTimeout(timer.current);
                setLoadState("error");
                onError?.();
              });
              return;
            }
            if (timer.current) clearTimeout(timer.current);
            setLoadState("error");
            onError?.();
          }}
        />
      </details>
      {loadState === "loading" && (
        <p className="note" role="status">
          Loading audio…
        </p>
      )}
      {loadState === "error" && (
        <p className="error-text" role="alert">
          Audio did not load. Check your connection and refresh the audio link
          to retry.
        </p>
      )}
    </div>
  );
}
