"use client";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { fixWebmDuration } from "@fix-webm-duration/fix";
import { Link, useRouter } from "~/components/navigation";
import { Mic } from "lucide-react";
import { Firefly, Jar, type JarFirefly } from "./mascot";
import { AudioPlayer } from "./audio-player";
import { api } from "~/trpc/react";
import {
  audioTypes,
  audioExtension,
  durationLabel,
  MAX_AUDIO_BYTES,
  MAX_DURATION_MS,
} from "~/lib/memo";
import { openMicrophone, microphoneError } from "~/lib/microphone";
type Stage =
  | "idle"
  | "starting"
  | "recording"
  | "finalizing"
  | "review"
  | "uploading"
  | "processing";
type Capture = {
  blob: Blob;
  durationMs: number;
  contentType: (typeof audioTypes)[number];
  url: string;
};
/** This week's jar, from the memo timeline. */
export type JarSummary = {
  fireflies: JarFirefly[];
  unfinished: string[];
  /** Memos in last week's jar; null when there is no earlier jar. */
  lastWeek: number | null;
};
export function Recorder({
  empty = false,
  jar,
  shelf,
  onProcessing,
}: {
  empty?: boolean;
  jar?: JarSummary;
  /** Past weeks, shown under the jar while idle. */
  shelf?: ReactNode;
  onProcessing: (
    memo: { id: string; durationMs: number; createdAt: string } | null,
  ) => void;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const [stage, setStage] = useState<Stage>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [quiet, setQuiet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasUploaded, setHasUploaded] = useState(false);
  const [capture, setCapture] = useState<Capture | null>(null);
  // Local time of day is only known in the browser; render it after mount.
  const greeting = useSyncExternalStore(
    noSubscription,
    () => timeOfDay(new Date()),
    () => "",
  );
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const previousStage = useRef<Stage>("idle");
  const mascot = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const interval = useRef<ReturnType<typeof setInterval> | null>(null);
  const objectUrl = useRef<string | null>(null);
  const mounted = useRef(true);
  const busy = useRef(false);
  const microphoneRequest = useRef<AbortController | null>(null);
  const uploadedId = useRef<string | null>(null);
  const reservedId = useRef<string | null>(null);
  const discardUpload = api.memos.discardUpload.useMutation();
  const presign = api.memos.presignUpload.useMutation();
  const confirm = api.memos.confirmUpload.useMutation();
  function releaseHardware() {
    if (interval.current) clearInterval(interval.current);
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    void audioContext.current?.close().catch(() => undefined);
    audioContext.current = null;
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      microphoneRequest.current?.abort();
      if (recorder.current) {
        recorder.current.onstop = null;
        if (recorder.current.state !== "inactive") recorder.current.stop();
      }
      releaseHardware();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);
  useEffect(() => {
    if (
      stage === "idle" ||
      stage === "starting" ||
      (!capture && stage !== "recording" && stage !== "finalizing")
    )
      return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [stage, capture]);
  async function discard() {
    if (busy.current) return;
    busy.current = true;
    try {
      if (reservedId.current && !uploadedId.current)
        await discardUpload.mutateAsync({ id: reservedId.current });
    } catch {
      setError("Could not discard the unfinished upload. Try again.");
      return;
    } finally {
      busy.current = false;
    }
    reservedId.current = null;
    void utils.memos.list.invalidate();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    uploadedId.current = null;
    setHasUploaded(false);
    setCapture(null);
    setElapsed(0);
    setError(null);
    setStage("idle");
  }
  async function start() {
    if (busy.current) return;
    busy.current = true;
    setQuiet(false);
    setStage("starting");
    setError(null);
    try {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === "undefined"
      )
        throw new Error(
          "Recording needs a supported browser on HTTPS or localhost.",
        );
      const mimeType = audioTypes.find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      if (!mimeType)
        throw new Error(
          "This browser cannot record a supported audio format. Try Chrome or Safari.",
        );
      const request = new AbortController();
      microphoneRequest.current = request;
      const media = await openMicrophone(request.signal);
      if (!mounted.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      const context = new AudioContext();
      audioContext.current = context;
      await context.resume();
      if (!mounted.current) {
        releaseHardware();
        return;
      }
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(media).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const record = new MediaRecorder(media, {
        mimeType,
        audioBitsPerSecond: 64_000,
      });
      recorder.current = record;
      const chunks: Blob[] = [];
      let size = 0;
      const began = performance.now();
      let failed = false;
      let peakRms = 0;
      record.ondataavailable = (event) => {
        if (event.data.size) {
          chunks.push(event.data);
          size += event.data.size;
          if (size >= MAX_AUDIO_BYTES - 128_000 && record.state === "recording")
            record.stop();
        }
      };
      record.onerror = () => {
        failed = true;
        if (record.state !== "inactive") record.stop();
        releaseHardware();
        if (mounted.current) {
          setStage("idle");
          setError("Recording was interrupted. Please try again.");
        }
      };
      record.onstop = async () => {
        const durationMs = Math.min(
          Math.round(performance.now() - began),
          MAX_DURATION_MS,
        );
        releaseHardware();
        if (!mounted.current || failed) return;
        setStage("finalizing");
        let blob = new Blob(chunks, { type: mimeType });
        if (mimeType.startsWith("audio/webm")) {
          try {
            blob = await fixWebmDuration(blob, durationMs, { logger: false });
          } catch {
            /* Preserve the original recording if metadata repair fails. */
          }
        }
        if (!mounted.current) return;
        setQuiet(peakRms < 0.001);
        if (!blob.size || blob.size > MAX_AUDIO_BYTES) {
          setError(
            "The recording is empty or over 15 MB. Please record again.",
          );
          setStage("idle");
          return;
        }
        const url = URL.createObjectURL(blob);
        objectUrl.current = url;
        const finished: Capture = {
          blob,
          contentType: mimeType,
          durationMs: Math.max(1, durationMs),
          url,
        };
        setCapture(finished);
        setElapsed(durationMs);
        setStage("review");
        if (peakRms >= 0.001) await save(finished);
      };
      record.start(1000);
      setStage("recording");
      interval.current = setInterval(() => {
        const ms = performance.now() - began;
        setElapsed(Math.min(ms, MAX_DURATION_MS));
        // The jar fills with light as the recording nears its limit.
        mascot.current?.style.setProperty(
          "--fill",
          Math.min(1, ms / MAX_DURATION_MS).toFixed(4),
        );
        if (ms >= MAX_DURATION_MS && record.state === "recording")
          record.stop();
      }, 200);
      // Recent levels, newest first, for the jar's waveform rings.
      const history: number[] = [];
      let lastPush = 0;
      const draw = (now = performance.now()) => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += ((v - 128) / 128) ** 2;
        const rms = Math.sqrt(sum / samples.length);
        peakRms = Math.max(peakRms, rms);
        // Map -48 dBFS..0 dBFS onto 0..1.
        const level = Math.max(
          0,
          Math.min(1, (20 * Math.log10(rms || 1e-5) + 48) / 48),
        );
        // Centre bar is live; each outer ring shows a slightly older level.
        if (now - lastPush > 90) {
          history.unshift(level);
          if (history.length > 5) history.pop();
          lastPush = now;
        }
        history[0] = level;
        history.forEach((value, ring) =>
          mascot.current?.style.setProperty(`--l${ring}`, value.toFixed(3)),
        );
        frame.current = requestAnimationFrame(draw);
      };
      draw();
    } catch (caught) {
      releaseHardware();
      if (mounted.current) {
        setStage("idle");
        setError(microphoneError(caught));
      }
    } finally {
      busy.current = false;
    }
  }
  async function importAudio(file: File) {
    if (busy.current) return;
    setError(null);
    const aliases: Record<string, (typeof audioTypes)[number]> = {
      "audio/x-m4a": "audio/mp4",
      "audio/x-wav": "audio/wav",
    };
    const type = aliases[file.type] ?? file.type;
    const contentType = audioTypes.find((value) => value === type);
    if (!contentType || !file.size || file.size > MAX_AUDIO_BYTES) {
      setError("Choose an MP3, M4A, WAV, Ogg, or WebM audio file up to 15 MB.");
      return;
    }
    busy.current = true;
    setStage("finalizing");
    const url = URL.createObjectURL(file);
    const element = new Audio();
    try {
      const durationMs = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            finish(
              new Error("Could not read this audio file. Try another file."),
            ),
          12000,
        );
        function finish(error?: Error) {
          clearTimeout(timer);
          element.onloadedmetadata = null;
          element.onerror = null;
          if (error) reject(error);
          else resolve(Math.round(element.duration * 1000));
        }
        element.onloadedmetadata = () => finish();
        element.onerror = () =>
          finish(new Error("This browser cannot read this audio file."));
        element.preload = "metadata";
        element.src = url;
      });
      if (
        !Number.isFinite(durationMs) ||
        durationMs <= 0 ||
        durationMs > MAX_DURATION_MS
      )
        throw new Error(
          "Choose an audio file with a readable duration of up to 15 minutes.",
        );
      if (!mounted.current) {
        URL.revokeObjectURL(url);
        return;
      }
      objectUrl.current = url;
      setCapture({ blob: file, contentType, durationMs, url });
      setElapsed(durationMs);
      setQuiet(false);
      setStage("review");
    } catch (error) {
      URL.revokeObjectURL(url);
      if (mounted.current) {
        setError(
          error instanceof Error ? error.message : "Could not open audio.",
        );
        setStage("idle");
      }
    } finally {
      element.removeAttribute("src");
      element.load();
      busy.current = false;
    }
  }
  async function save(recording = capture) {
    const capture = recording;
    if (!capture || busy.current) return;
    busy.current = true;
    setError(null);
    try {
      let memoId = uploadedId.current;
      if (!memoId) {
        setStage("uploading");
        const signed = await presign.mutateAsync({
          memoId: (reservedId.current ??= crypto.randomUUID()),
          contentType: capture.contentType,
          size: capture.blob.size,
          durationMs: capture.durationMs,
        });
        const response = await fetch(signed.url, {
          method: "PUT",
          headers: { "content-type": capture.contentType },
          body: capture.blob,
          signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok)
          throw new Error(
            "Upload failed. Your recording is still here; try saving again.",
          );
        memoId = signed.memoId;
        uploadedId.current = memoId;
        setHasUploaded(true);
      }
      setStage("processing");
      onProcessing({
        id: memoId,
        durationMs: capture.durationMs,
        createdAt: new Date().toISOString(),
      });
      const result = await confirm.mutateAsync({ memoId });
      if (result.status !== "ready") {
        setError(
          result.error ??
            "This memo is still processing. Keep this page open and retry shortly; your original recording is still here.",
        );
        setStage("review");
        void utils.memos.list.invalidate();
        return;
      }
      void utils.memos.list.invalidate();
      router.push(`/memos/${memoId}`);
      // Release the local preview once the server confirms the memo has been saved.
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
      setCapture(null);
      uploadedId.current = null;
      reservedId.current = null;
      setHasUploaded(false);
      setStage("idle");
    } catch {
      setError(
        uploadedId.current
          ? "Your recording is uploaded. We could not confirm processing; retry or open it from your log."
          : "Upload did not finish. Your recording is still here. Check your connection and try Save memo again, or download it before leaving.",
      );
      void utils.memos.list.invalidate();
      setStage("review");
    } finally {
      onProcessing(null);
      busy.current = false;
    }
  }
  function uploadAgain() {
    if (busy.current) return;
    uploadedId.current = null;
    reservedId.current = null;
    setHasUploaded(false);
    void save();
  }
  useEffect(() => {
    // The control a keyboard user pressed can disappear when the stage
    // changes; move focus to the next logical control instead of <body>.
    const prev = previousStage.current;
    previousStage.current = stage;
    const focusWasHere =
      document.activeElement === document.body ||
      !!document.activeElement?.closest(".recorder");
    if (!focusWasHere) return;
    if (stage === "review" && prev === "finalizing")
      saveButton.current?.focus();
    if (stage === "idle" && prev !== "idle" && prev !== "starting")
      recordButton.current?.focus();
  }, [stage]);
  const nearLimit =
    stage === "recording" && elapsed >= MAX_DURATION_MS - 60_000;
  const working =
    stage === "finalizing" || stage === "uploading" || stage === "processing";
  const showRecordButton =
    stage === "idle" || stage === "starting" || stage === "recording";
  return (
    <section className="recorder" data-stage={stage} aria-label="Recorder">
      <div className="recorder-hero">
        <div className="recorder-mascot" ref={mascot}>
          <Jar fireflies={jar?.fireflies} />
          <Firefly motion={stage === "processing" ? "pulse" : "float"} />
        </div>
        <div className="recorder-side">
          {stage === "recording" ? (
            <p className="eyebrow recording-eyebrow" aria-hidden="true">
              Recording
            </p>
          ) : (
            stage === "idle" &&
            greeting && <p className="eyebrow">{greeting}</p>
          )}
          {stage === "idle" && (
            <h2 className="recorder-heading">
              {empty
                ? "Your jar is empty. Catch a thought."
                : jar && !jar.fireflies.length && jar.lastWeek !== null
                  ? "A fresh jar for a new week."
                  : "What’s on your mind?"}
            </h2>
          )}
          {stage === "recording" && (
            <>
              <span className="timecode" aria-hidden="true">
                {durationLabel(elapsed)}
              </span>
              <span className="sr-only">Elapsed {durationLabel(elapsed)}.</span>
            </>
          )}
          {showRecordButton && (
            <div className="recorder-controls">
              <button
                ref={recordButton}
                className={stage === "recording" ? "rec-btn stop" : "rec-btn"}
                aria-label={stage === "recording" ? "Stop recording" : "Record"}
                aria-disabled={stage === "starting" ? true : undefined}
                onClick={() =>
                  stage === "recording"
                    ? recorder.current?.stop()
                    : void start()
                }
              >
                {stage === "recording" ? (
                  <span className="rec-dot" aria-hidden="true" />
                ) : (
                  <Mic size={28} aria-hidden="true" />
                )}
              </button>
              {stage === "idle" && (
                <label className="link-btn audio-upload">
                  or upload audio
                  <input
                    type="file"
                    accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void importAudio(file);
                    }}
                  />
                </label>
              )}
            </div>
          )}
          {stage === "idle" && (
            <p className="note jar-meta">
              {empty ? (
                "Tap record and talk. You’ll get a transcript, a summary and tags."
              ) : jar ? (
                <>
                  {jar.fireflies.length
                    ? `${countLabel(jar.fireflies.length)} this week`
                    : jar.lastWeek !== null
                      ? `Last week you caught ${countLabel(jar.lastWeek)}`
                      : "Nothing caught yet this week"}
                  {jar.unfinished.length > 0 && (
                    <>
                      {" · "}
                      <Link
                        className="jar-unfinished"
                        href={`/memos/${jar.unfinished[0]}`}
                      >
                        {jar.unfinished.length} unfinished
                      </Link>
                    </>
                  )}
                </>
              ) : null}
            </p>
          )}
          <p className="stage-label" role="status">
            {nearLimit
              ? "Under 1 min left · stops at 15:00"
              : stage === "processing"
                ? `Transcribing your ${durationLabel(capture?.durationMs ?? elapsed)} memo…`
                : stage === "review" && hasUploaded
                  ? "Saved · processing unfinished"
                  : stageLabel[stage]}
          </p>
        </div>
      </div>
      {stage === "starting" && (
        <p className="note" role="status">
          Allow microphone access in your browser’s permission prompt. If no
          prompt appears, check the microphone permission beside the address
          bar.
        </p>
      )}
      {quiet && capture && (
        <p className="note" role="status">
          The microphone picked up little or no sound. Play this recording
          before saving; check your input device or microphone mute setting if
          it is silent.
        </p>
      )}
      {capture && (
        <div className="review">
          <AudioPlayer
            key={capture.url}
            src={capture.url}
            contentType={capture.contentType}
            durationMs={capture.durationMs}
            label="Preview recording"
          />
          <div className="review-actions">
            <button
              className="btn"
              onClick={discard}
              disabled={working || discardUpload.isPending}
            >
              {hasUploaded ? "Keep for later" : "Discard"}
            </button>
            <button
              ref={saveButton}
              className="btn primary"
              onClick={() => void save()}
              disabled={working || discardUpload.isPending}
            >
              {working
                ? "Working…"
                : hasUploaded
                  ? "Retry processing"
                  : "Save memo"}
            </button>
          </div>
        </div>
      )}
      {capture && !working && (
        <div className="recovery">
          <a
            className="link-btn"
            href={capture.url}
            download={`voice-memo.${audioExtension(capture.contentType)}`}
          >
            Download original recording
          </a>
          {hasUploaded && error && (
            <button
              className="link-btn"
              disabled={discardUpload.isPending}
              onClick={uploadAgain}
            >
              Upload again as a new memo
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {stage === "idle" && shelf}
    </section>
  );
}

const noSubscription = () => () => undefined;

function countLabel(count: number) {
  return `${count} ${count === 1 ? "thought" : "thoughts"}`;
}

function timeOfDay(now: Date) {
  const day = now.toLocaleDateString("en-US", { weekday: "long" });
  const hour = now.getHours();
  const part =
    hour < 5
      ? "night"
      : hour < 12
        ? "morning"
        : hour < 17
          ? "afternoon"
          : hour < 22
            ? "evening"
            : "night";
  return `${day} ${part}`;
}

// Idle needs no status text: the heading and the Record button say it.
const stageLabel: Record<Stage, string> = {
  idle: "",
  starting: "Opening microphone…",
  recording: "Recording. Tap to stop and save.",
  finalizing: "Preparing playback…",
  review: "Review · not saved yet",
  uploading: "Uploading…",
  processing: "Transcribing and summarizing…",
};
