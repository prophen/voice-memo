"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "~/trpc/react";
import { LiveConversation } from "~/lib/live-conversation";
import { liveVoices, type LiveCaption, type LiveVoice } from "~/lib/live";
import { MEMO_DELETING_EVENT, type ConversationTurn } from "~/lib/conversation";
import type { Answer } from "~/server/services/assistant";
import { approach } from "./smooth";

// Pip is the firefly voice of Thoughtjar. This provider lives in the shell so
// a conversation (and a live call) survives opening a cited memo.

export type PipMessage =
  | { id: number; role: "you"; text: string }
  | { id: number; role: "pip"; answer: Answer };

/** What Pip is doing, for the firefly's animation and the status line. */
export type PipPhase =
  "idle" | "connecting" | "listening" | "thinking" | "speaking";

type Call = {
  active: boolean;
  ending: boolean;
  muted: boolean;
  blocked: boolean;
  connected: boolean;
  lookup: boolean;
  status: string;
};

type PipContext = {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Collapsed to the corner chip (a live call, or after opening a source). */
  minimized: boolean;
  minimize: () => void;
  view: "chat" | "settings";
  setView: (view: "chat" | "settings") => void;
  trigger: React.RefObject<HTMLButtonElement | null>;
  messages: PipMessage[];
  phase: PipPhase;
  call: Call;
  captions: LiveCaption[];
  voice: LiveVoice;
  setVoice: (voice: LiveVoice) => void;
  typing: boolean;
  askError: string | null;
  /** Calls onAnswered only when the question gets an answer. */
  askTyped: (question: string, onAnswered?: () => void) => void;
  startCall: () => void;
  endCall: () => void;
  toggleMute: () => void;
  enableAudio: () => void;
  newConversation: () => void;
  /** Current loudness 0..1 of Pip's voice and of your microphone. */
  levels: () => { pip: number; you: number };
};

const Ctx = createContext<PipContext | null>(null);
/** Pip's chosen voice, or the default outside the provider. */
export function usePipVoice(): LiveVoice {
  return useContext(Ctx)?.voice ?? "marin";
}
export function usePip() {
  const value = useContext(Ctx);
  if (!value) throw new Error("usePip must be used inside PipProvider");
  return value;
}

const VOICE_KEY = "thoughtjar.pip-voice";
const idleCall: Call = {
  active: false,
  ending: false,
  muted: false,
  blocked: false,
  connected: false,
  lookup: false,
  status: "",
};

function rms(analyser: AnalyserNode | null, buffer: Uint8Array<ArrayBuffer>) {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(buffer);
  let sum = 0;
  for (const v of buffer) sum += ((v - 128) / 128) ** 2;
  const value = Math.sqrt(sum / buffer.length);
  // Map -48 dBFS..0 dBFS onto 0..1, like the recorder.
  return Math.max(0, Math.min(1, (20 * Math.log10(value || 1e-5) + 48) / 48));
}

/**
 * Provides Pip unless an outer PipProvider already does. The edge SPA mounts
 * one above its routes so opening a memo doesn't remount Pip; the Next app's
 * private layout already persists across routes.
 */
export function PipBoundary({ children }: { children: React.ReactNode }) {
  return useContext(Ctx) ? children : <PipProvider>{children}</PipProvider>;
}

export const AGE_ACCESS_RESTRICTED_EVENT = "thoughtjar:age-access-restricted";

export function PipProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpenState] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [messages, setMessages] = useState<PipMessage[]>([]);
  const [call, setCall] = useState<Call>(idleCall);
  const [captions, setCaptions] = useState<LiveCaption[]>([]);
  // The voice list only renders after the sheet opens, so reading storage
  // here can't cause a hydration mismatch.
  const [voice, setVoiceState] = useState<LiveVoice>(() => {
    try {
      const saved =
        typeof window === "undefined" ? null : localStorage.getItem(VOICE_KEY);
      if (saved && (liveVoices as readonly string[]).includes(saved))
        return saved as LiveVoice;
    } catch {
      /* Storage can be unavailable; the default voice is fine. */
    }
    return "marin";
  });
  const [speaking, setSpeaking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const history = useRef<ConversationTurn[]>([]);
  const nextId = useRef(1);
  const conversationVersion = useRef(0);
  const audio = useRef<HTMLAudioElement>(null);
  const live = useRef<LiveConversation | null>(null);
  const context = useRef<AudioContext | null>(null);
  const pipAnalyser = useRef<AnalyserNode | null>(null);
  const youAnalyser = useRef<AnalyserNode | null>(null);
  const buffer = useRef(new Uint8Array(512));
  const utils = api.useUtils();
  const ask = api.memos.ask.useMutation();

  const setVoice = useCallback((next: LiveVoice) => {
    setVoiceState(next);
    try {
      localStorage.setItem(VOICE_KEY, next);
    } catch {
      /* Keep the choice for this page only. */
    }
  }, []);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    setMinimized(false);
    if (next) setView("chat");
  }, []);
  const minimize = useCallback(() => {
    setOpenState(false);
    setMinimized(true);
  }, []);

  // Old "Ask your memos" links (/#ask-heading) and /#pip open Pip, on load
  // and on later hash or history navigation.
  useEffect(() => {
    const check = () => {
      if (["#ask-heading", "#pip"].includes(window.location.hash))
        setOpen(true);
    };
    const id = setTimeout(check);
    window.addEventListener("hashchange", check);
    window.addEventListener("popstate", check);
    return () => {
      clearTimeout(id);
      window.removeEventListener("hashchange", check);
      window.removeEventListener("popstate", check);
    };
  }, [setOpen]);

  const addTurn = useCallback((question: string, answer: Answer) => {
    history.current = [
      ...history.current,
      {
        question,
        answer: answer.answer,
        sourceIds: answer.sources.map((source) => source.id),
      },
    ].slice(-6);
    setMessages((list) =>
      [
        ...list,
        { id: nextId.current++, role: "you" as const, text: question },
        { id: nextId.current++, role: "pip" as const, answer },
      ].slice(-24),
    );
  }, []);

  const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const askTyped = useCallback(
    (question: string, onAnswered?: () => void) => {
      const text = question.trim();
      if (!text || ask.isPending) return;
      const version = conversationVersion.current;
      ask.mutate(
        { question: text, history: history.current, timezone: timezone() },
        {
          onSuccess: (answer) => {
            if (version !== conversationVersion.current) return;
            addTurn(text, answer);
            onAnswered?.();
          },
        },
      );
    },
    [ask, addTurn],
  );

  const analyse = useCallback((stream: MediaStream, target: "pip" | "you") => {
    const audioContext = context.current;
    if (!audioContext) return;
    try {
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      // Analyse only; never connect to the destination (no double playback).
      audioContext.createMediaStreamSource(stream).connect(analyser);
      (target === "pip" ? pipAnalyser : youAnalyser).current = analyser;
    } catch {
      /* Without levels Pip still shows text states. */
    }
  }, []);

  const levels = useCallback(
    () => ({
      pip: rms(pipAnalyser.current, buffer.current),
      you: rms(youAnalyser.current, buffer.current),
    }),
    [],
  );

  // Pip "speaks" while its voice is audible. Hysteresis keeps the state
  // steady: it starts after a short run of sound and holds through the
  // natural pauses between Pip's words and sentences.
  // Stops as soon as a call starts ending, so "speaking" can't linger while
  // the session closes.
  useEffect(() => {
    if (!call.active || call.ending) return;
    let frame = 0;
    let smooth = 0;
    let loudSince = 0;
    let lastLoud = -Infinity;
    let current = false;
    let previous = performance.now();
    const loop = (now: number) => {
      // Time-based smoothing (~50ms), so onset doesn't depend on frame rate.
      smooth = approach(smooth, levels().pip, now - previous, 50);
      previous = now;
      if (smooth > 0.16) {
        loudSince ||= now;
        lastLoud = now;
      } else loudSince = 0;
      const next = current
        ? now - lastLoud < 1200
        : loudSince > 0 && now - loudSince > 150;
      current = next;
      setSpeaking((was) => (was === next ? was : next));
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [call.active, call.ending, levels]);

  const startCall = useCallback(() => {
    if (!audio.current || live.current) return;
    // Create the audio context inside the tap so Safari allows it.
    try {
      context.current ??= new AudioContext();
      void context.current.resume();
    } catch {
      context.current = null;
    }
    setCaptions([]);
    setCall({ ...idleCall, active: true, status: "Connecting…" });
    const conversation = new LiveConversation(audio.current, {
      ask: (question, signal) =>
        utils.client.memos.ask.mutate(
          { question, history: history.current, timezone: timezone() },
          { signal },
        ),
      answer: addTurn,
      captions: setCaptions,
      status: (status) => setCall((c) => ({ ...c, status })),
      playbackBlocked: () => setCall((c) => ({ ...c, blocked: true })),
      connected: () => setCall((c) => ({ ...c, connected: true })),
      lookup: (busy) => setCall((c) => ({ ...c, lookup: busy })),
      microphone: (stream) => analyse(stream, "you"),
      ending: () => setCall((c) => ({ ...c, ending: true })),
      ended: () => {
        live.current = null;
        pipAnalyser.current = null;
        youAnalyser.current = null;
        setCall((c) => ({ ...idleCall, status: c.status }));
      },
    });
    live.current = conversation;
    void conversation.start(voice);
  }, [addTurn, analyse, utils, voice]);

  const endCall = useCallback(() => {
    if (!live.current) return;
    setCall((c) => ({ ...c, ending: true, status: "Ending conversation…" }));
    live.current.end();
  }, []);
  const toggleMute = useCallback(() => {
    setCall((c) => {
      live.current?.mute(!c.muted);
      return { ...c, muted: !c.muted };
    });
  }, []);
  const enableAudio = useCallback(() => {
    void audio.current
      ?.play()
      .then(() => setCall((c) => ({ ...c, blocked: false })))
      .catch(() =>
        setCall((c) => ({
          ...c,
          status: "Playback is blocked. Check your device audio settings.",
        })),
      );
  }, []);
  const newConversation = useCallback(() => {
    conversationVersion.current++;
    live.current?.dispose();
    live.current = null;
    history.current = [];
    setCaptions([]);
    setMessages([]);
    ask.reset();
    setView("chat");
  }, [ask]);

  useEffect(() => {
    const reset = () => {
      newConversation();
      setCall({
        ...idleCall,
        status: "Memo library changed. Start a new conversation to continue.",
      });
    };
    const restricted = () => {
      newConversation();
      setOpenState(false);
      setMinimized(false);
      setCall(idleCall);
    };
    window.addEventListener(MEMO_DELETING_EVENT, reset);
    window.addEventListener(AGE_ACCESS_RESTRICTED_EVENT, restricted);
    return () => {
      window.removeEventListener(MEMO_DELETING_EVENT, reset);
      window.removeEventListener(AGE_ACCESS_RESTRICTED_EVENT, restricted);
    };
  }, [newConversation]);

  // End a live call when the page is hidden, as before, and on unmount.
  useEffect(() => {
    const hidden = () => {
      if (document.hidden && live.current) live.current.end();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      live.current?.dispose();
      live.current = null;
      void context.current?.close();
    };
  }, []);

  const phase: PipPhase = call.active
    ? !call.connected
      ? "connecting"
      : call.lookup
        ? "thinking"
        : speaking && !call.ending
          ? "speaking"
          : "listening"
    : ask.isPending
      ? "thinking"
      : "idle";

  const value = useMemo<PipContext>(
    () => ({
      open,
      setOpen,
      minimized,
      minimize,
      view,
      setView,
      trigger,
      messages,
      phase,
      call,
      captions,
      voice,
      setVoice,
      typing: ask.isPending,
      askError: ask.error?.message ?? null,
      askTyped,
      startCall,
      endCall,
      toggleMute,
      enableAudio,
      newConversation,
      levels,
    }),
    [
      open,
      setOpen,
      minimized,
      minimize,
      view,
      messages,
      phase,
      call,
      captions,
      voice,
      setVoice,
      ask.isPending,
      ask.error,
      askTyped,
      startCall,
      endCall,
      toggleMute,
      enableAudio,
      newConversation,
      levels,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Lives outside the sheet so minimizing never interrupts Pip. */}
      <audio
        ref={audio}
        autoPlay
        playsInline
        aria-label="Pip's voice"
        onPlaying={(event) => {
          const stream = event.currentTarget.srcObject;
          if (stream instanceof MediaStream && !pipAnalyser.current)
            analyse(stream, "pip");
        }}
      />
    </Ctx.Provider>
  );
}
