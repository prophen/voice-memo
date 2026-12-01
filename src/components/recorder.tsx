"use client";
import { useEffect, useRef, useState } from "react";
import { fixWebmDuration } from "@fix-webm-duration/fix";
import { useRouter } from "~/components/navigation";
import { Mic } from "lucide-react";
import { Firefly, Jar } from "./mascot";
import { AudioPlayer } from "./audio-player";
import { api } from "~/trpc/react";
import {
  audioTypes,
  audioExtension,
  durationLabel,
  MAX_AUDIO_BYTES,
  MAX_DURATION_MS,
} from "~/lib/memo";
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
export function Recorder({
  empty = false,
  onProcessing,
}: {
  empty?: boolean;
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
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const lane = useRef<HTMLCanvasElement>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const previousStage = useRef<Stage>("idle");
  const mascot = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const interval = useRef<ReturnType<typeof setInterval> | null>(null);
  const objectUrl = useRef<string | null>(null);
  const mounted = useRef(true);
  const busy = useRef(false);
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
      if (recorder.current) {
        recorder.current.onstop = null;
        if (recorder.current.state !== "inactive") recorder.current.stop();
      }
      releaseHardware();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);
  useEffect(() => {
    if (stage === "idle") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [stage]);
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
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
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
        if (ms >= MAX_DURATION_MS && record.state === "recording")
          record.stop();
      }, 200);
      // Level history for the scrolling lane; newest on the right.
      const history: number[] = [];
      const styles = getComputedStyle(document.documentElement);
      const amber = styles.getPropertyValue("--amber").trim();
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
        if (now - lastPush > 80) {
          history.push(level);
          if (history.length > 36) history.shift();
          lastPush = now;
        }
        drawLane(lane.current, history, amber);
        mascot.current?.style.setProperty("--input-level", String(level));
        frame.current = requestAnimationFrame(draw);
      };
      draw();
    } catch (caught) {
      releaseHardware();
      if (mounted.current) {
        setStage("idle");
        setError(
          caught instanceof DOMException && caught.name === "NotAllowedError"
            ? "Microphone access was denied. Allow it in your browser and try again."
            : caught instanceof Error
              ? caught.message
              : "Could not start recording.",
        );
      }
    } finally {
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
      <div className="transport">
        {empty && stage === "idle" ? (
          <div className="empty-recorder">
            <Firefly size={100} motion="float" />
            <h2>Your jar is empty. Catch a thought.</h2>
            <p className="note">
              Tap record and talk. You’ll get a transcript, a summary and tags.
            </p>
          </div>
        ) : (
          <div className="recorder-mascot" ref={mascot}>
            <Jar
              fill={
                stage === "processing"
                  ? 0.55
                  : stage === "recording"
                    ? Math.min(1, 0.12 + elapsed / 120_000)
                    : 0
              }
            />
            <Firefly motion={stage === "processing" ? "pulse" : "float"} />
          </div>
        )}
        {stage === "recording" && (
          <>
            <span className="timecode" aria-hidden="true">
              {durationLabel(elapsed)}
            </span>
            <span className="sr-only">Elapsed {durationLabel(elapsed)}.</span>
            <div className="lane" aria-hidden="true">
              <canvas ref={lane} />
            </div>
          </>
        )}
        {showRecordButton && (
          <button
            ref={recordButton}
            className={stage === "recording" ? "rec-btn stop" : "rec-btn"}
            aria-label={stage === "recording" ? "Stop recording" : "Record"}
            aria-disabled={stage === "starting" ? true : undefined}
            onClick={() =>
              stage === "recording" ? recorder.current?.stop() : void start()
            }
          >
            {stage === "recording" ? (
              <span className="rec-dot" aria-hidden="true" />
            ) : (
              <Mic size={34} aria-hidden="true" />
            )}
          </button>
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
    </section>
  );
}

const stageLabel: Record<Stage, string> = {
  idle: "Record",
  starting: "Opening microphone…",
  recording: "Recording. Tap to stop and save.",
  finalizing: "Preparing playback…",
  review: "Review · not saved yet",
  uploading: "Uploading…",
  processing: "Transcribing and summarizing…",
};

function fit(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { ctx: canvas.getContext("2d"), w, h, dpr };
}

function drawLane(
  canvas: HTMLCanvasElement | null,
  history: number[],
  color: string,
) {
  if (!canvas) return;
  const { ctx, w, h, dpr } = fit(canvas);
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  const step = w / 36;
  const width = Math.min(5 * dpr, step * 0.6);
  ctx.fillStyle = color;
  history.forEach((level, index) => {
    const height = Math.max(3 * dpr, level * h * 0.9);
    const x = (36 - history.length + index) * step + (step - width) / 2;
    ctx.beginPath();
    ctx.roundRect(x, (h - height) / 2, width, height, 2 * dpr);
    ctx.fill();
  });
}
