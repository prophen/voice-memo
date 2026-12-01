"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Pause,
  Play,
  Mic,
  MicOff,
  Minus,
  SendHorizontal,
  Settings,
  Square,
  X,
} from "lucide-react";
import { Link } from "~/components/navigation";
import { useSpeech } from "~/components/use-speech";
import { liveVoices, type LiveVoice } from "~/lib/live";
import type { Answer } from "~/server/services/assistant";
import { usePip, type PipPhase } from "./pip-provider";
import { approach } from "./smooth";

const DOCKED = "(min-width: 900px)";
const phaseText: Record<PipPhase, string> = {
  idle: "Answers from your memos",
  connecting: "Connecting…",
  listening: "Listening",
  thinking: "Looking through your memos…",
  speaking: "Speaking",
};
const capitalize = (value: string) => value[0]!.toUpperCase() + value.slice(1);

/** Pip's firefly art, swapped for the glow version in dark mode. */
function PipArt({ size, alt = "" }: { size: number; alt?: string }) {
  return (
    <picture>
      <source
        srcSet="/thoughtjar/firefly-glow.png"
        media="(prefers-color-scheme: dark)"
      />
      <img
        src="/thoughtjar/firefly.png"
        alt={alt}
        width={size}
        height={size}
        decoding="async"
      />
    </picture>
  );
}

/** The large firefly. Its glow follows Pip's voice while speaking. */
function PipHero({
  phase,
  compact = false,
  children,
}: {
  phase: PipPhase;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  const { levels } = usePip();
  const glow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (phase !== "speaking") {
      glow.current?.style.removeProperty("--pip-level");
      return;
    }
    let frame = 0;
    let smooth = 0;
    let previous = performance.now();
    const loop = (now: number) => {
      smooth = approach(smooth, levels().pip, now - previous, 40);
      previous = now;
      glow.current?.style.setProperty("--pip-level", smooth.toFixed(3));
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [phase, levels]);
  return (
    <div
      className={compact ? "pip-hero compact" : "pip-hero"}
      data-phase={phase}
    >
      <div className="pip-fly" ref={glow}>
        <span className="pip-halo" aria-hidden="true" />
        <PipArt size={compact ? 72 : 120} />
      </div>
      {children}
    </div>
  );
}

/**
 * Your voice, drawn like the jar's waveform: the jar is you, Pip is the AI.
 * Stays in place for the whole call and fades back while Pip speaks.
 */
function YourWave({ quiet }: { quiet: boolean }) {
  const { levels } = usePip();
  const bars = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const recent: number[] = [];
    let frame = 0;
    let last = 0;
    let smooth = 0;
    let previousFrame = performance.now();
    const loop = (now: number) => {
      // Rise quickly, fall gently, so bars glide instead of jumping.
      const raw = quiet ? 0 : levels().you;
      smooth = approach(
        smooth,
        raw,
        now - previousFrame,
        raw > smooth ? 30 : 130,
      );
      previousFrame = now;
      const level = smooth;
      if (now - last > 90) {
        recent.unshift(level);
        recent.length = Math.min(recent.length, 5);
        last = now;
      }
      recent[0] = level;
      recent.forEach((value, ring) =>
        bars.current?.style.setProperty(`--l${ring}`, value.toFixed(3)),
      );
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [levels, quiet]);
  return (
    <div
      className={quiet ? "pip-yourwave quiet" : "pip-yourwave"}
      ref={bars}
      aria-hidden="true"
    >
      {Array.from({ length: 9 }, (_, index) => (
        <i
          key={index}
          style={
            {
              "--lv": `var(--l${Math.abs(index - 4)}, 0)`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

function PipAnswer({ answer }: { answer: Answer }) {
  const { minimize } = usePip();
  const { voice } = usePip();
  const { audio, busy, error, speak, failed } = useSpeech(answer.answer, voice);
  return (
    <div className="pip-msg">
      <span className="pip-avatar small">
        <PipArt size={32} alt="Pip" />
      </span>
      <div className="pip-bubble">
        <p>{answer.answer}</p>
        {!!answer.sources.length && (
          <div className="pip-sources">
            <span className="note">
              From {answer.sources.length}{" "}
              {answer.sources.length === 1 ? "memo" : "memos"}
            </span>
            {answer.sources.map((source) => (
              <Link
                key={source.id}
                className="pip-source"
                href={`/memos/${source.id}`}
                // Opening a memo keeps the conversation; Pip minimizes.
                onClick={minimize}
              >
                <b>{source.title}</b>
                <q>{source.quote}</q>
                <small>{new Date(source.createdAt).toLocaleDateString()}</small>
              </Link>
            ))}
          </div>
        )}
        {audio ? (
          <audio
            key={audio}
            controls
            preload="metadata"
            src={audio}
            aria-label="Pip's spoken answer"
            onError={failed}
          />
        ) : (
          <button
            type="button"
            className="link-btn"
            disabled={busy}
            onClick={() => void speak()}
          >
            {busy ? "Preparing audio…" : "Listen"}
          </button>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

const SUGGESTIONS = [
  "What did I record today?",
  "What are my open to-dos?",
  "Sum up this week",
];

function Chat() {
  const pip = usePip();
  const { messages, phase, call, captions, typing, askError } = pip;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, typing, phase]);
  const empty = !messages.length && !call.active && !typing;
  return (
    <div className="pip-body">
      {empty ? (
        <PipHero phase="idle">
          <p className="pip-state">
            Hi, I’m Pip. Ask me about anything you’ve recorded.
          </p>
          <div className="pip-suggest">
            {SUGGESTIONS.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => pip.askTyped(text)}
              >
                {text}
              </button>
            ))}
          </div>
        </PipHero>
      ) : (
        messages.map((message) =>
          message.role === "you" ? (
            <p key={message.id} className="pip-you">
              {message.text}
            </p>
          ) : (
            // Re-mount per voice, so a new voice gets a fresh Listen.
            <PipAnswer
              key={`${message.id}-${pip.voice}`}
              answer={message.answer}
            />
          ),
        )
      )}
      {(call.active || typing) && (
        <PipHero phase={phase} compact={!!messages.length}>
          <p className="pip-state" role="status">
            {
              // Speaking, listening and thinking describe Pip right now; the
              // call status is for connecting and problems.
              !call.active
                ? phaseText.thinking
                : phase === "connecting"
                  ? call.status || phaseText.connecting
                  : phaseText[phase]
            }
          </p>
          {call.active && phase !== "connecting" && (
            <YourWave quiet={phase !== "listening" || call.muted} />
          )}
        </PipHero>
      )}
      {!!captions.length && (
        <details className="pip-captions">
          <summary>Live transcript</summary>
          <div>
            {captions.map((caption, index) => (
              <p key={index}>
                <strong>{caption.role === "user" ? "You" : "Pip"}</strong>
                {caption.text}
              </p>
            ))}
          </div>
        </details>
      )}
      {askError && (
        <p role="alert" className="error-text">
          {askError}
        </p>
      )}
      {!call.active && call.status && !call.status.startsWith("Ending") && (
        <p className="note">{call.status}</p>
      )}
      <div ref={end} />
    </div>
  );
}

function Footer() {
  const pip = usePip();
  const [question, setQuestion] = useState("");
  const { call } = pip;
  if (call.active)
    return (
      <div className="pip-foot">
        <div className="pip-call-buttons">
          <button
            type="button"
            className="btn"
            disabled={call.ending}
            aria-pressed={call.muted}
            onClick={pip.toggleMute}
          >
            {call.muted ? <MicOff size={18} aria-hidden="true" /> : null}
            {call.muted ? "Unmute mic" : "Mute mic"}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={call.ending}
            onClick={pip.endCall}
          >
            <Square size={14} fill="currentColor" aria-hidden="true" />
            End conversation
          </button>
        </div>
        {call.blocked && !call.ending && (
          <button type="button" className="btn" onClick={pip.enableAudio}>
            Enable audio
          </button>
        )}
        <p className="pip-ai-note">
          {call.muted ? "Microphone muted. " : "Microphone on. "}
          AI-generated voice · answers come from your memos
        </p>
      </div>
    );
  return (
    <div className="pip-foot">
      <button
        type="button"
        className="btn primary pip-talk"
        disabled={pip.typing}
        onClick={pip.startCall}
      >
        <Mic size={20} aria-hidden="true" />
        Talk to Pip
      </button>
      <form
        className="pip-type"
        onSubmit={(event) => {
          event.preventDefault();
          if (!question.trim()) return;
          // Keep the draft until it's answered, so a failure can be retried.
          pip.askTyped(question, () => setQuestion(""));
        }}
      >
        <label className="sr-only" htmlFor="pip-question">
          Type a question
        </label>
        <input
          id="pip-question"
          value={question}
          maxLength={2000}
          autoComplete="off"
          placeholder="Or type a question"
          disabled={pip.typing}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button
          className="btn"
          aria-label="Ask Pip"
          disabled={!question.trim() || pip.typing}
        >
          <SendHorizontal size={18} aria-hidden="true" />
        </button>
      </form>
      <p className="pip-ai-note">
        AI-generated voice · answers come from your memos
      </p>
    </div>
  );
}

function VoiceSettings() {
  const pip = usePip();
  const preview = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<LiveVoice | null>(null);
  useEffect(() => () => preview.current?.pause(), []);
  function play(voice: LiveVoice) {
    preview.current?.pause();
    if (playing === voice) {
      setPlaying(null);
      return;
    }
    const sample = new Audio(`/thoughtjar/voices/${voice}.mp3`);
    preview.current = sample;
    // Ignore events from a sample that has since been replaced.
    const done = () => {
      if (preview.current === sample) setPlaying(null);
    };
    sample.onended = done;
    sample.onerror = done;
    setPlaying(voice);
    void sample.play().catch(done);
  }
  return (
    <div className="pip-body pip-settings">
      <button
        type="button"
        className="link-btn"
        onClick={() => pip.setView("chat")}
      >
        <ArrowLeft size={16} aria-hidden="true" />
        Back to chat
      </button>
      <h3 id="pip-voice-heading">Pip’s voice</h3>
      <p className="note">
        {pip.call.active
          ? "You can change the voice after this conversation ends."
          : "Pip talks and reads answers in this voice. Your choice is saved on this device."}
      </p>
      <div
        className="pip-voices"
        role="radiogroup"
        aria-labelledby="pip-voice-heading"
      >
        {liveVoices.map((voice: LiveVoice) => (
          <div key={voice} className="pip-voice">
            <button
              type="button"
              className="pip-preview"
              aria-label={
                playing === voice
                  ? `Stop ${capitalize(voice)} preview`
                  : `Hear ${capitalize(voice)} say hi`
              }
              onClick={() => play(voice)}
            >
              {playing === voice ? (
                <Pause size={14} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={14} fill="currentColor" aria-hidden="true" />
              )}
            </button>
            <label>
              <input
                type="radio"
                name="pip-voice"
                value={voice}
                checked={pip.voice === voice}
                disabled={pip.call.active}
                onChange={() => pip.setVoice(voice)}
              />
              <span>{capitalize(voice)}</span>
              {pip.voice === voice && <Check size={18} aria-hidden="true" />}
            </label>
          </div>
        ))}
      </div>
      <h3>Conversation</h3>
      <p className="note">
        Pip keeps up to six questions in mind while this page is open.
      </p>
      <button
        type="button"
        className="btn"
        disabled={pip.call.active || pip.typing || !pip.messages.length}
        onClick={pip.newConversation}
      >
        New conversation
      </button>
    </div>
  );
}

/** Header button that opens Pip. */
export function PipButton() {
  const { open, setOpen, trigger } = usePip();
  return (
    <button
      ref={trigger}
      type="button"
      className="btn small pip-open-btn"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      {/* Pip's own firefly plus a visible label, on every screen size, so
          it's clear this is where you talk to Pip. */}
      <span className="pip-open-icon" aria-hidden="true">
        <PipArt size={26} />
      </span>
      <span className="pip-open-label">Ask Pip</span>
    </button>
  );
}

/** Bottom sheet on phones, docked side panel on wide screens. */
export function PipSheet() {
  const pip = usePip();
  const { open, setOpen, minimize, minimized, view, phase, call, trigger } =
    pip;
  const dialog = useRef<HTMLDialogElement>(null);
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(DOCKED);
    const update = () => setDocked(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const root = document.documentElement;
    if (open) {
      if (element.open) element.close();
      // Docked: the page stays usable beside Pip. Sheet: a true modal.
      if (docked) element.show();
      else element.showModal();
      root.classList.toggle("pip-docked", docked);
      element.querySelector<HTMLElement>(".pip-head h2")?.focus();
    } else if (element.open) {
      element.close();
      root.classList.remove("pip-docked");
      trigger.current?.focus();
    }
    return () => root.classList.remove("pip-docked");
  }, [open, docked, trigger]);
  const live = call.active;
  return (
    <>
      <dialog
        ref={dialog}
        className="pip-sheet"
        aria-labelledby="pip-title"
        onCancel={(event) => {
          event.preventDefault();
          setOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && docked) setOpen(false);
        }}
        onClick={(event) => {
          // A tap on the backdrop (outside the sheet) closes it.
          if (event.target === event.currentTarget && !docked) {
            const box = event.currentTarget.getBoundingClientRect();
            if (event.clientY < box.top) setOpen(false);
          }
        }}
      >
        <div className="pip-grab" aria-hidden="true" />
        <header className="pip-head">
          <span className="pip-avatar">
            <PipArt size={44} />
          </span>
          <div className="pip-who">
            <h2 id="pip-title" tabIndex={-1}>
              Pip
            </h2>
            <p className="note">
              {view === "settings" ? "Voice and settings" : phaseText[phase]}
            </p>
          </div>
          <button
            type="button"
            className="btn icon"
            aria-label="Voice and settings"
            aria-pressed={view === "settings"}
            onClick={() =>
              pip.setView(view === "settings" ? "chat" : "settings")
            }
          >
            <Settings size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn icon"
            aria-label={live ? "Minimize and keep talking" : "Close"}
            onClick={() => (live ? minimize() : setOpen(false))}
          >
            {live ? (
              <Minus size={20} aria-hidden="true" />
            ) : (
              <X size={20} aria-hidden="true" />
            )}
          </button>
        </header>
        {/* Settings unmount when Pip closes, which stops any preview. */}
        {view === "settings" && open ? <VoiceSettings /> : <Chat />}
        {view === "chat" && <Footer />}
      </dialog>
      {!open && (live || minimized) && (
        <button
          type="button"
          className="pip-chip"
          onClick={() => setOpen(true)}
          aria-label={
            live
              ? `Reopen Pip. ${phaseText[phase]}.`
              : "Reopen your chat with Pip"
          }
        >
          <span className="pip-avatar">
            <PipArt size={40} />
          </span>
          <span className="pip-chip-text">
            <b>Pip</b>
            <small>
              {live
                ? `${phaseText[phase]} · tap to open`
                : "Tap to reopen your chat"}
            </small>
          </span>
          {live && <span className="pip-live-dot" aria-hidden="true" />}
        </button>
      )}
    </>
  );
}
