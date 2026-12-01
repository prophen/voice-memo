"use client";
import { useEffect, useRef, useState } from "react";
import { LiveConversation } from "~/lib/live-conversation";
import { liveVoices, type LiveCaption, type LiveVoice } from "~/lib/live";
import type { Answer } from "~/server/services/assistant";

export function TalkButton({ ask, onAnswer, disabled, onBusy }: {
  ask: (question: string, signal: AbortSignal) => Promise<Answer>;
  onAnswer: (question: string, answer: Answer) => void;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [voice, setVoice] = useState<LiveVoice>("marin");
  const [active, setActive] = useState(false);
  const [ending, setEnding] = useState(false);
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [status, setStatus] = useState("Start a live conversation about your memos.");
  const [captions, setCaptions] = useState<LiveCaption[]>([]);
  const audio = useRef<HTMLAudioElement>(null);
  const call = useRef<LiveConversation | null>(null);
  useEffect(() => {
    const hidden = () => { if (document.hidden && call.current) { setEnding(true); call.current.end(); } };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      call.current?.dispose();
      call.current = null;
    };
  }, []);
  function start() {
    if (!audio.current || active) return;
    setActive(true); setEnding(false); setMuted(false); setBlocked(false); setCaptions([]);
    onBusy(true);
    const live = new LiveConversation(audio.current, {
      ask, answer: onAnswer, captions: setCaptions, status: setStatus,
      playbackBlocked: () => setBlocked(true),
      ended: () => { setActive(false); setEnding(false); setMuted(false); onBusy(false); },
    });
    call.current = live;
    void live.start(voice);
  }
  return <div className="talk-controls">
    <label className="voice-choice">Conversation voice
      <select value={voice} disabled={active} onChange={(event) => {
        const next = event.target.value as LiveVoice;
        setVoice(next);
      }}>{liveVoices.map((value) => <option key={value} value={value}>{value[0]!.toUpperCase() + value.slice(1)}</option>)}</select>
    </label>
    <div className="turn-buttons">
      <button type="button" className="btn primary" disabled={disabled || active} onClick={start}>Talk</button>
      {active && <>
        <button type="button" className="btn" disabled={ending} aria-pressed={muted} onClick={() => { call.current?.mute(!muted); setMuted(!muted); }}>{muted ? "Unmute mic" : "Mute mic"}</button>
        <button type="button" className="btn" disabled={ending} onClick={() => { setEnding(true); setStatus("Ending conversation…"); call.current?.end(); }}>End conversation</button>
      </>}
      {blocked && active && !ending && <button type="button" className="btn" onClick={() => {
        void audio.current?.play().then(() => setBlocked(false)).catch(() => setStatus("Playback is blocked. Check your device audio settings."));
      }}>Enable audio</button>}
    </div>
    <audio ref={audio} autoPlay playsInline aria-label="Live conversation audio" />
    <p className="note" role="status">{status}</p>
    {active && !ending && <p className="note">{muted ? "Microphone muted." : "Microphone stays on until you mute it or end the conversation."} AI-generated voice.</p>}
    {!!captions.length && <details className="live-captions">
      <summary>Conversation transcript</summary>
      <div>{captions.map((caption, index) => <p key={index}><strong>{caption.role === "user" ? "You" : "Assistant"}</strong>{caption.text}</p>)}</div>
    </details>}
  </div>;
}
