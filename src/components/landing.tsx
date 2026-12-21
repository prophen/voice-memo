"use client";
import { useRef, useState } from "react";
import {
  Calendar,
  Check,
  Link2,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Text,
} from "lucide-react";
import { Link } from "~/components/navigation";
import { BrandImage } from "~/components/brand-image";
import { ThemeToggle } from "./theme-toggle";
import { Brand } from "./brand";
import { Firefly } from "./mascot";
import { sampleMemo } from "~/lib/sample-memo";

const features = [
  {
    icon: Check,
    title: "Saves itself",
    text: "Stop recording and it’s safe. There’s no save button.",
  },
  {
    icon: Text,
    title: "Transcript and summary",
    text: "Plus a title, tags, mood and energy.",
  },
  {
    icon: PenLine,
    title: "Turn into a draft",
    text: "Reshape a memo into something ready to send.",
  },
  {
    icon: RotateCcw,
    title: "Morning rewind",
    text: "Yesterday’s thoughts and loose threads, read aloud.",
  },
  {
    icon: Calendar,
    title: "Reminders",
    text: "Send a thought to your calendar for later.",
  },
  {
    icon: Link2,
    title: "Share or email",
    text: "Send a transcript, and turn the link off any time.",
  },
];

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function SamplePlayer({
  playing,
  time,
  onToggle,
  onSeek,
}: {
  playing: boolean;
  time: number;
  onToggle: () => void;
  onSeek: (seconds: number, play?: boolean) => void;
}) {
  const total = sampleMemo.durationMs / 1000;
  let current = -1;
  sampleMemo.lines.forEach((line, i) => {
    if (time >= line.start) current = i;
  });
  if (!playing && time === 0) current = -1;
  return (
    <section id="example" className="landing-example wrap-wide">
      <h2>Hear an example</h2>
      <p className="landing-sub">
        A real {Math.round(sampleMemo.durationMs / 1000)}-second memo, and what
        Thoughtjar wrote from it. Nothing below was edited.
      </p>
      <div className="landing-example-grid">
        <div className="panel landing-player">
          <div
            className="playback-controls landing-player-bar"
            style={
              {
                "--playback-progress": `${(Math.min(time, total) / total) * 100}%`,
              } as React.CSSProperties
            }
          >
            <button
              type="button"
              className="play-btn"
              aria-label={playing ? "Pause example" : "Play example"}
              onClick={onToggle}
            >
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </button>
            <input
              type="range"
              aria-label="Position in example"
              min={0}
              max={total}
              step={0.1}
              value={Math.min(time, total)}
              onChange={(event) => onSeek(Number(event.target.value))}
            />
            <span className="timecode">
              {clock(time)} / {clock(total)}
            </span>
          </div>
          <ol className="landing-lines" aria-label="Transcript">
            {sampleMemo.lines.map((line, i) => (
              <li key={line.start}>
                <button
                  type="button"
                  className={i === current ? "current" : undefined}
                  aria-current={i === current ? "true" : undefined}
                  onClick={() => onSeek(line.start, true)}
                >
                  {line.text}
                </button>
              </li>
            ))}
          </ol>
        </div>
        <article className="panel landing-result">
          <p className="label">What Thoughtjar made</p>
          <h3>{sampleMemo.title}</h3>
          <p>{sampleMemo.summary}</p>
          <blockquote className="quote">“{sampleMemo.pullQuote}”</blockquote>
          <div className="tags">
            {sampleMemo.tags.map((tag) => (
              <span key={tag} className="chip">
                {tag}
              </span>
            ))}
          </div>
          <p className="landing-mood">
            Mood: {sampleMemo.mood} · Energy: {sampleMemo.energy}
          </p>
        </article>
      </div>
    </section>
  );
}

export function Landing() {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  function toggle() {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  }
  function seek(seconds: number, play = false) {
    const el = audio.current;
    if (!el) return;
    el.currentTime = seconds;
    if (play) void el.play().catch(() => undefined);
  }
  return (
    <div className="landing">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap-wide topbar-inner">
          <Brand />
          <nav className="topbar-actions" aria-label="Main">
            <ThemeToggle />
            <a className="landing-navlink" href="#how">
              How it works
            </a>
            <Link className="btn small sign-out" href="/login">
              Sign in
            </Link>
            <Link
              className="btn small primary landing-signup"
              href="/login?mode=signup"
            >
              Sign up
            </Link>
          </nav>
        </div>
      </header>
      <main id="main">
        <section className="landing-hero wrap-wide">
          <div>
            <p className="landing-eyebrow">
              Voice memos that write themselves up
            </p>
            <h1>Talk it out. Find it later.</h1>
            <p className="landing-lead">
              Thoughtjar turns your rambling voice notes into titles, summaries
              and searchable transcripts, then lets you ask them questions.
            </p>
            <div className="landing-cta">
              <Link className="btn primary" href="/login?mode=signup">
                Start your jar
              </Link>
              <a
                className="btn"
                href="#example"
                onClick={() => {
                  void audio.current?.play().catch(() => undefined);
                }}
              >
                Hear an example
              </a>
            </div>
            <p className="landing-note">
              Private to your account. Recordings up to 15 minutes.{" "}
              <Link href="/privacy">Privacy policy</Link>{" · "}
              <Link href="/support">Support</Link>
            </p>
          </div>
          <div className="landing-phone" aria-hidden>
            <Firefly size={64} motion="float" />
            <div className="landing-card new">
              <div className="landing-card-head">
                <b>{sampleMemo.title}</b>
                <span>{clock(sampleMemo.durationMs / 1000)}</span>
              </div>
              <p>
                Try a Saturday market stall before signing a lease on a bakery.
              </p>
              <div className="tags">
                {sampleMemo.tags.slice(0, 3).map((tag) => (
                  <span key={tag} className="chip">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
            <div className="landing-card">
              <div className="landing-card-head">
                <b>A quieter morning</b>
                <span>1:33</span>
              </div>
              <p>Walk to the coffee shop before looking at your phone.</p>
              <div className="tags">
                <span className="chip">routine</span>
              </div>
            </div>
            <div className="landing-recbar">
              <span className="landing-recdot" />
              <b className="timecode">0:42</b>
              <span>Recording…</span>
            </div>
          </div>
        </section>

        <section className="landing-pip">
          <div className="wrap-wide landing-pip-inner">
            <BrandImage
              src="/thoughtjar/firefly-glow.png"
              alt=""
              width={112}
              height={112}
            />
            <div>
              <h2>Meet Pip.</h2>
              <p>
                Ask your memos anything, out loud or typed. Pip answers with the
                words you actually said.
              </p>
              <blockquote>
                “If the sourdough sells out by 10, that’s the answer.”
              </blockquote>
            </div>
          </div>
        </section>

        <SamplePlayer
          onSeek={seek}
          playing={playing}
          time={time}
          onToggle={toggle}
        />

        <section id="how" className="landing-features wrap-wide">
          <h2>Everything after you hit stop</h2>
          <div className="landing-grid">
            {features.map(({ icon: Icon, title, text }) => (
              <div key={title} className="panel landing-feature">
                <span className="landing-icon">
                  <Icon aria-hidden />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="wrap-wide">
          <div className="landing-band">
            <h2>Your next idea needs a jar.</h2>
            <Link className="btn" href="/login?mode=signup">
              Start your jar
            </Link>
          </div>
        </section>
      </main>
      <footer className="wrap-wide landing-footer">
        Thoughtjar. Private to your account. Recordings up to 15 minutes.
      </footer>
      <audio
        ref={audio}
        src={sampleMemo.audioSrc}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onSeeked={(event) => setTime(event.currentTarget.currentTime)}
      />
    </div>
  );
}
