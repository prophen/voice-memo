"use client";
import { useEffect, useRef, useState } from "react";
import type { LiveVoice } from "~/lib/live";

/** Generates spoken audio for text on request; returns a paused player URL. */
export function useSpeech(text: string, voice: LiveVoice = "marin") {
  const [audio, setAudio] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const objectUrl = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      abort.current?.abort();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );
  async function speak() {
    setBusy(true);
    setError("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await fetch("/api/voice", {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-memo": "1" },
        body: JSON.stringify({ text, voice }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(120000),
        ]),
      });
      if (!response.ok) throw new Error(await response.text());
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      // Mount a fresh, paused player. Async generation outlives Safari's user
      // activation, so attempting play here can leave misleading native controls.
      setAudio(url);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof Error
            ? e.message
            : "Could not generate audio. Try again.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function failed() {
    setAudio(null);
    setError("Audio playback failed. Try Listen again.");
  }
  return { audio, busy, error, speak, failed };
}
