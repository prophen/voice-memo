import {
  appendCaption,
  commentaryChunks,
  type LiveCaption,
  type LiveVoice,
} from "./live";
import type { Answer } from "~/server/services/assistant";

type Callbacks = {
  ask: (question: string, signal: AbortSignal) => Promise<Answer>;
  answer: (question: string, answer: Answer) => void;
  captions: (captions: LiveCaption[]) => void;
  status: (status: string) => void;
  ended: () => void;
  playbackBlocked: () => void;
  // Optional hooks for UI that visualises the call (Pip's states).
  connected?: () => void;
  lookup?: (busy: boolean) => void;
  microphone?: (stream: MediaStream) => void;
  /** Called as soon as the call starts ending (playback stops), before cleanup. */
  ending?: () => void;
};
export class LiveConversation {
  private peer: RTCPeerConnection | null = null;
  private events: RTCDataChannel | null = null;
  private mic: MediaStream | null = null;
  private abort = new AbortController();
  private lookup: AbortController | null = null;
  private captions: LiveCaption[] = [];
  private seen = new Set<string>();
  private ready = false;
  private ending = false;
  private finished = false;
  private closingTimer?: ReturnType<typeof setTimeout>;
  private startupTimer?: ReturnType<typeof setTimeout>;
  private durationTimer?: ReturnType<typeof setTimeout>;
  private lookupTimer?: ReturnType<typeof setTimeout>;
  private currentDelegation: string | null = null;
  constructor(
    private audio: HTMLAudioElement,
    private callbacks: Callbacks,
  ) {}
  private send(event: object) {
    if (this.ready && this.events?.readyState === "open")
      this.events.send(JSON.stringify(event));
  }
  async start(voice: LiveVoice) {
    try {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof RTCPeerConnection === "undefined"
      )
        throw new Error(
          "Live conversation is unavailable in this browser. Type a question instead.",
        );
      this.callbacks.status("Connecting to GPT-Live…");
      this.startupTimer = setTimeout(
        () => this.fail("Connection timed out. Please try again."),
        30000,
      );
      const peer = new RTCPeerConnection();
      this.peer = peer;
      peer.ontrack = (event) => {
        if (this.ending) return;
        this.audio.srcObject = new MediaStream([event.track]);
        void this.audio.play().catch(() => {
          if (!this.ending) this.callbacks.playbackBlocked();
        });
      };
      peer.onconnectionstatechange = () => {
        if (
          !this.ending &&
          ["failed", "disconnected"].includes(peer.connectionState)
        )
          this.fail("Connection lost. Tap Talk to reconnect.");
      };
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (this.ending) {
        mic.getTracks().forEach((track) => track.stop());
        return;
      }
      this.mic = mic;
      this.callbacks.microphone?.(mic);
      mic.getAudioTracks().forEach((track) => peer.addTrack(track, mic));
      const events = peer.createDataChannel("oai-events");
      this.events = events;
      events.onmessage = (message) => {
        if (typeof message.data !== "string") return;
        try {
          this.receive(JSON.parse(message.data) as Record<string, unknown>);
        } catch {
          /* Ignore malformed remote events, never treat them as instructions. */
        }
      };
      events.onclose = () => {
        if (!this.finished)
          this.fail("Conversation disconnected. Tap Talk to reconnect.");
      };
      await peer.setLocalDescription(await peer.createOffer());
      await this.gatherIce(peer);
      if (this.ending) return;
      const response = await fetch("/api/live", {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-memo": "1" },
        body: JSON.stringify({ sdp: peer.localDescription?.sdp, voice }),
        signal: this.abort.signal,
      });
      if (!response.ok) throw new Error(await response.text());
      const result = (await response.json()) as { transport: { sdp: string } };
      if (this.ending) return;
      await peer.setRemoteDescription({
        type: "answer",
        sdp: result.transport.sdp,
      });
    } catch (error) {
      if (!this.ending)
        this.fail(
          error instanceof Error
            ? error.message
            : "Could not connect. Please try again.",
        );
    }
  }
  private gatherIce(peer: RTCPeerConnection) {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const clean = () => {
        clearTimeout(timeout);
        peer.removeEventListener("icegatheringstatechange", check);
        this.abort.signal.removeEventListener("abort", cancelled);
      };
      const check = () => {
        if (peer.iceGatheringState === "complete") {
          clean();
          resolve();
        }
      };
      const cancelled = () => {
        clean();
        reject(new Error("Cancelled"));
      };
      const timeout = setTimeout(() => {
        clean();
        reject(new Error("Could not establish an audio connection."));
      }, 10000);
      peer.addEventListener("icegatheringstatechange", check);
      this.abort.signal.addEventListener("abort", cancelled, { once: true });
      if (this.abort.signal.aborted) cancelled();
      else check();
    });
  }
  private receive(event: Record<string, unknown>) {
    if (event.type === "session.closed") {
      this.cleanup();
      return;
    }
    if (this.ending) return;
    if (typeof event.event_id === "string") {
      if (this.seen.has(event.event_id)) return;
      this.seen.add(event.event_id);
      if (this.seen.size > 4000)
        this.seen.delete(this.seen.values().next().value!);
    }
    if (event.type === "session.started") {
      this.ready = true;
      clearTimeout(this.startupTimer);
      this.callbacks.connected?.();
      this.callbacks.status(
        "Connected · microphone on · you can interrupt or ask a follow-up",
      );
      this.durationTimer = setTimeout(() => {
        this.callbacks.status(
          "Conversation ended after 15 minutes. Tap Talk to continue.",
        );
        this.end();
      }, 15 * 60000);
    } else if (
      event.type === "session.input_transcript.delta" ||
      event.type === "session.output_transcript.delta"
    ) {
      if (
        typeof event.delta !== "string" ||
        typeof event.start_ms !== "number" ||
        typeof event.end_ms !== "number"
      )
        return;
      this.captions = appendCaption(
        this.captions,
        event.type === "session.input_transcript.delta" ? "user" : "assistant",
        event.delta,
        event.start_ms,
        event.end_ms,
      );
      this.callbacks.captions(this.captions);
      // A corrected request invalidates in-flight lookup results. Re-run against
      // the newest transcript after fragments settle, keeping its delegation ID.
      if (
        event.type === "session.input_transcript.delta" &&
        this.currentDelegation
      )
        this.scheduleLookup(this.currentDelegation);
    } else if (event.type === "session.delegation.created") {
      const delegation = event.delegation as
        { id?: unknown; target?: unknown } | undefined;
      if (delegation?.target === "client" && typeof delegation.id === "string")
        this.scheduleLookup(delegation.id);
    } else if (event.type === "error") {
      this.fail(
        "GPT-Live encountered a connection or session error. Please reconnect.",
      );
    }
  }
  private scheduleLookup(id: string) {
    this.lookup?.abort();
    clearTimeout(this.lookupTimer);
    this.currentDelegation = id;
    this.lookupTimer = setTimeout(() => void this.search(id), 400);
  }
  private async search(id: string) {
    if (this.ending) return;
    const lookup = new AbortController();
    this.lookup = lookup;
    const latest =
      [...this.captions].reverse().find((caption) => caption.role === "user")
        ?.text ?? "";
    if (!latest.trim()) {
      this.send({
        type: "session.commentary.append",
        event_id: crypto.randomUUID(),
        delegation_id: id,
        content:
          "The question transcript has not arrived. Please ask the user to repeat the question; no memo lookup has completed.",
      });
      this.currentDelegation = null;
      return;
    }
    const question = this.captions
      .map((caption) => `${caption.role}: ${caption.text}`)
      .join("\n")
      .slice(-2000);
    this.callbacks.status("Looking through your memos · you can keep talking");
    this.callbacks.lookup?.(true);
    try {
      const answer = await this.callbacks.ask(question, lookup.signal);
      if (lookup.signal.aborted || this.ending) return;
      this.callbacks.answer(latest, answer);
      for (const content of commentaryChunks(answer.answer))
        this.send({
          type: "session.commentary.append",
          event_id: crypto.randomUUID(),
          delegation_id: id,
          content,
        });
      this.callbacks.status(
        "Connected · microphone on · you can interrupt or ask a follow-up",
      );
    } catch {
      if (!lookup.signal.aborted && !this.ending) {
        this.send({
          type: "session.commentary.append",
          event_id: crypto.randomUUID(),
          delegation_id: id,
          content:
            "Memo lookup failed. Tell the user it failed and invite them to try again. Do not invent an answer.",
        });
        this.callbacks.status("Memo lookup failed · you can ask again");
      }
    } finally {
      if (this.lookup === lookup) this.callbacks.lookup?.(false);
      if (this.lookup === lookup && !lookup.signal.aborted)
        this.currentDelegation = null;
    }
  }
  mute(muted: boolean) {
    this.mic?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }
  end() {
    if (this.ending) return;
    this.ending = true;
    this.callbacks.ending?.();
    this.abort.abort();
    this.lookup?.abort();
    clearTimeout(this.lookupTimer);
    clearTimeout(this.startupTimer);
    clearTimeout(this.durationTimer);
    this.mic?.getTracks().forEach((track) => track.stop());
    this.audio.pause();
    this.audio.srcObject = null;
    if (this.ready && this.events?.readyState === "open") {
      this.send({ type: "session.close" });
      this.closingTimer = setTimeout(() => this.cleanup(), 5000);
    } else this.cleanup();
  }
  dispose() {
    this.end();
    this.cleanup();
  }
  private fail(message: string) {
    this.callbacks.status(message);
    this.end();
  }
  private cleanup() {
    if (this.finished) return;
    this.finished = true;
    this.ending = true;
    this.abort.abort();
    this.lookup?.abort();
    clearTimeout(this.lookupTimer);
    clearTimeout(this.startupTimer);
    clearTimeout(this.durationTimer);
    clearTimeout(this.closingTimer);
    this.mic?.getTracks().forEach((track) => track.stop());
    this.audio.pause();
    this.audio.srcObject = null;
    if (this.events) this.events.onclose = null;
    this.events?.close();
    this.peer?.close();
    this.callbacks.ended();
  }
}
