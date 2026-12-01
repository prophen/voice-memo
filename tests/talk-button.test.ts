// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LiveConversation } from "../src/lib/live-conversation";
import { appendCaption, commentaryChunks } from "../src/lib/live";
import type { Answer } from "../src/server/services/assistant";
const answer: Answer = { answer: "Your demo is next week.", sources: [] };
let channel: Channel;
let peer: Peer;
class Channel {
  readyState = "open";
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn(); close = vi.fn();
  emit(event: object) { this.onmessage?.({ data: JSON.stringify(event) }); }
}
class Peer {
  iceGatheringState = "complete";
  connectionState = "connected";
  localDescription = { sdp: "v=0\r\nsynthetic local offer" };
  ontrack: ((event: { track: object }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  addTrack = vi.fn();
  createDataChannel() { channel = new Channel(); return channel; }
  createOffer = vi.fn(async () => this.localDescription);
  setLocalDescription = vi.fn(async () => undefined);
  setRemoteDescription = vi.fn(async () => undefined);
  close = vi.fn();
}
const track = { enabled: true, stop: vi.fn() };
const permission = vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }));
const ask = vi.fn(async () => answer);
const accepted = vi.fn();
const ended = vi.fn();
const status = vi.fn();
const play = vi.fn(async () => undefined);
const pause = vi.fn();
let call: LiveConversation;
let audio: HTMLAudioElement;
async function settle() { for (let n = 0; n < 20; n++) await Promise.resolve(); }
function transcript(delta = "When is my demo?", start = 0) { channel.emit({ type: "session.input_transcript.delta", delta, start_ms: start, end_ms: start + 100 }); }
function delegate(id = "request_1") { channel.emit({ type: "session.delegation.created", delegation: { id, target: "client" } }); }
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  track.enabled = true;
  ask.mockResolvedValue(answer);
  permission.mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] });
  peer = new Peer();
  vi.stubGlobal("RTCPeerConnection", function () { return peer; });
  vi.stubGlobal("MediaStream", class {});
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: permission } });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ session: { id: "live_test" }, transport: { sdp: "v=0 remote" } })));
  audio = document.createElement("audio");
  audio.play = play; audio.pause = pause;
  call = new LiveConversation(audio, { ask, answer: accepted, status, ended, captions: vi.fn(), playbackBlocked: vi.fn() });
});
afterEach(() => { call.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); });
it("negotiates WebRTC, waits for started and delegates memo lookup without upload/transcription/TTS", async () => {
  await call.start("cedar");
  expect(fetch).toHaveBeenCalledOnce();
  expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: "answer", sdp: "v=0 remote" });
  expect(channel.send).not.toHaveBeenCalled();
  channel.emit({ type: "session.started" });
  transcript(); delegate();
  await vi.advanceTimersByTimeAsync(450);
  expect(ask).toHaveBeenCalledWith("user: When is my demo?", expect.any(AbortSignal));
  expect(accepted).toHaveBeenCalledWith("When is my demo?", answer);
  expect(channel.send.mock.calls.map((args) => String(args[0])).join()).toContain('"delegation_id":"request_1"');
  expect(fetch).toHaveBeenCalledOnce();
  peer.ontrack?.({ track: {} }); await settle();
  expect(play).toHaveBeenCalled();
});
it("stops microphone and audio immediately, waits for final close, and drops pending results", async () => {
  let resolve: (value: Answer) => void = () => undefined;
  ask.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  await call.start("marin"); channel.emit({ type: "session.started" }); transcript(); delegate();
  await vi.advanceTimersByTimeAsync(450);
  call.end();
  expect(track.stop).toHaveBeenCalled(); expect(pause).toHaveBeenCalled();
  expect(channel.send).toHaveBeenLastCalledWith(JSON.stringify({ type: "session.close" }));
  expect(peer.close).not.toHaveBeenCalled();
  resolve(answer); await settle(); expect(accepted).not.toHaveBeenCalled();
  channel.emit({ type: "session.closed" });
  expect(peer.close).toHaveBeenCalled(); expect(ended).toHaveBeenCalledOnce();
});
it("supersedes a pending lookup when the user corrects their question", async () => {
  let resolve: (value: Answer) => void = () => undefined;
  ask.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  await call.start("marin"); channel.emit({ type: "session.started" }); transcript(); delegate();
  await vi.advanceTimersByTimeAsync(450);
  transcript(" I mean the design demo.", 200);
  resolve(answer); await settle(); expect(accepted).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(450);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(accepted).toHaveBeenCalledOnce();
});
it("releases microphone permission granted after cancellation", async () => {
  let grant: (value: Awaited<ReturnType<typeof permission>>) => void = () => undefined;
  permission.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
  const pending = call.start("marin"); call.end();
  grant({ getTracks: () => [track], getAudioTracks: () => [track] }); await pending;
  expect(track.stop).toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
});
it("mutes the mic and closes stalled sessions after the grace period", async () => {
  await call.start("marin"); channel.emit({ type: "session.started" });
  call.mute(true); expect(track.enabled).toBe(false);
  call.mute(false); expect(track.enabled).toBe(true);
  call.end(); await vi.advanceTimersByTimeAsync(5000);
  expect(ended).toHaveBeenCalledOnce();
});
it("reports ending immediately, before the session finishes closing", async () => {
  const ending = vi.fn();
  const live = new LiveConversation(audio, { ask, answer: accepted, status, ended, captions: vi.fn(), playbackBlocked: vi.fn(), ending });
  await live.start("marin"); channel.emit({ type: "session.started" });
  live.end();
  expect(ending).toHaveBeenCalledOnce();
  expect(ended).not.toHaveBeenCalled();
  live.dispose();
});

it("reports ending when the connection fails", async () => {
  const ending = vi.fn();
  const live = new LiveConversation(audio, { ask, answer: accepted, status, ended, captions: vi.fn(), playbackBlocked: vi.fn(), ending });
  await live.start("marin"); channel.emit({ type: "error" });
  expect(ending).toHaveBeenCalledOnce();
  live.dispose();
});

it("preserves caption fragments and bounds commentary payloads", () => {
  const captions = appendCaption([], "user", "What is", 0, 100);
  expect(appendCaption(captions, "user", " my plan?", 100, 200)[0]?.text).toBe("What is my plan?");
  const text = "A complete thought. ".repeat(100) + "🎙".repeat(200);
  const chunks = commentaryChunks(text);
  expect(chunks.join("")).toBe(text);
  for (const chunk of chunks) expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(450);
});

it("does not resend old voice answers as part of a new memo question", async () => {
  await call.start("marin");
  channel.emit({ type: "session.started" });
  transcript("What was my old plan?");
  channel.emit({ type: "session.output_transcript.delta", delta: "Deleted memo details.", start_ms: 200, end_ms: 300 });
  transcript("What memos remain?", 2000);
  delegate();
  await vi.advanceTimersByTimeAsync(450);
  expect(ask).toHaveBeenCalledWith("user: What memos remain?", expect.any(AbortSignal));
});
