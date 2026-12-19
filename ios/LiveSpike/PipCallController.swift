import AVFoundation
import Combine
import Observation
import SwiftUI
import ThoughtjarCore
@preconcurrency import WebRTC

@MainActor @Observable final class PipCallController {
    private static let initializeSSL = RTCInitializeSSL()
    private(set) var live: PipLiveConversation?
    private(set) var failure: String?
    var voice = PipVoice.marin
    #if DEBUG && LOCAL_PIP
    private var peers: LocalPeers?
    var requestPermission: @MainActor () async -> Bool = { true }
    var audioGate: @MainActor (Bool) -> Void = { _ in }
    #else
    private var peers: PipPeer?
    private func requestPermission() async -> Bool { await AVAudioApplication.requestRecordPermission() }
    private func audioGate(_ enabled: Bool) { RTCAudioSession.sharedInstance().isAudioEnabled = enabled }
    #endif
    var active: Bool { attempt != nil }
    var durationLimit: Duration = .seconds(900)
    private var duration: Task<Void, Never>?
    private var lease: MicrophoneCoordinator.Lease?
    weak var model: AppModel?
    var connectionTimeout: Duration = .seconds(30)
    private var deadline: Task<Void, Never>?
    private var setup: Task<Void, Never>?
    private var mediaReady = false
    var notifications: NotificationCenter = .default
    private var observers = Set<AnyCancellable>()
    private var attempt: UUID?

    func sceneChanged(_ phase: ScenePhase) {
        if phase != .active { end() }
    }

    private func observeAudio(_ id: UUID) {
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                     AVAudioSession.mediaServicesWereLostNotification, AVAudioSession.mediaServicesWereResetNotification] {
            notifications.publisher(for: name).sink { @Sendable [weak self] event in
                if name == AVAudioSession.interruptionNotification {
                    guard event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt ==
                            AVAudioSession.InterruptionType.began.rawValue else { return }
                } else if name == AVAudioSession.routeChangeNotification {
                    guard Self.lostRoute(event) else { return }
                }
                Task { @MainActor [weak self] in
                    guard let self, self.attempt == id else { return }
                    self.disconnect("Audio interrupted. Start a new call when ready.")
                }
            }.store(in: &observers)
        }
    }

    private nonisolated static func lostRoute(_ event: Notification) -> Bool {
        guard let raw = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return false }
        let previous = event.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
        let current = AVAudioSession.sharedInstance().currentRoute
        return lostRoute(reason, previous: previous?.outputs.map(\.portType) ?? [],
                         current: current.outputs.map(\.portType))
    }

    nonisolated static func lostRoute(_ reason: AVAudioSession.RouteChangeReason,
                                      previous: [AVAudioSession.Port], current: [AVAudioSession.Port]) -> Bool {
        if reason == .noSuitableRouteForCategory { return true }
        let headsets: Set<AVAudioSession.Port> = [.headphones, .bluetoothHFP, .bluetoothA2DP, .bluetoothLE]
        // Losing one headset need not expose audio if another has taken over.
        if !current.isEmpty && current.allSatisfy(headsets.contains) { return false }
        return reason == .oldDeviceUnavailable || previous.contains(where: headsets.contains)
    }

    func start() {
        guard setup == nil, live == nil else { return }
        guard let model, model.account?.verified == true, !model.busy,
              let client = model.api, let token = client.token,
              !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            failure = "Sign in again to talk to Pip."
            return
        }
        let selectedVoice = voice
        failure = nil
        let id = UUID()
        attempt = id
        observeAudio(id)
        let expires = ContinuousClock.now + connectionTimeout
        deadline = Task { [weak self] in
            do { try await Task.sleep(until: expires, clock: .continuous) } catch { return }
            guard let self, self.attempt == id, !Task.isCancelled else { return }
            self.disconnect("Connection timed out. Try again.")
        }
        setup = Task {
            do {
                try Task.checkCancellation()
                let reservation = try await MicrophoneCoordinator.shared.start(.pipCall) {}
                if Task.isCancelled {
                    MicrophoneCoordinator.shared.release(reservation) {}
                    return
                }
                lease = reservation
                model.playback.stop()
                guard await requestPermission() else {
                    throw APIError(status: 0, message: "Allow microphone access in Settings to talk to Pip.")
                }
                try Task.checkCancellation()
                _ = Self.initializeSSL
                #if DEBUG && LOCAL_PIP
                let pair = try LocalPeers()
                LocalService.peers = pair
                #else
                let pair = try PipPeer()
                #endif
                peers = pair
                let conversation = PipLiveConversation(voice: selectedVoice, client: client, authorizationFailed: { [weak self] error in
                    guard let self, self.attempt == id else { return }
                    self.end()
                    self.model?.handleAuthorization(error)
                }) { [weak self, weak pair] data in
                    guard let pair else { return }
                    do { try pair.send(String(decoding: data, as: UTF8.self), on: pair.events) }
                    catch {
                        if self?.attempt == id { self?.disconnect() }
                    }
                }
                conversation.outputChanged = { [weak pair] enabled in
                    for receiver in pair?.caller.receivers ?? [] {
                        (receiver.track as? RTCAudioTrack)?.isEnabled = enabled
                    }
                }
                live = conversation
                pair.client.receive = { [weak self, weak conversation] data in
                    guard let self, let conversation, self.live === conversation else { return }
                    conversation.receive(data)
                    if case .failed(let message) = conversation.call.phase {
                        self.disconnect(message)
                    } else if conversation.call.session == nil {
                        self.end()
                    } else {
                        self.startMediaIfReady()
                    }
                }
                #if DEBUG && LOCAL_PIP
                pair.server.receive = { [weak self, weak pair] data in
                    guard let self, let pair, self.peers === pair,
                          let message = try? JSONDecoder().decode([String: String].self, from: data),
                          message["type"] == "session.commentary.append",
                          let text = message["content"] else { return }
                    self.transcript(text, user: false)
                }
                #endif
                pair.client.closed = { [weak self, weak pair] in
                    guard let pair, self?.peers === pair else { return }
                    self?.disconnect()
                }
                let offer = try await pair.makeOffer()
                let response = try await client.startPipSession(offer: offer, voice: selectedVoice)
                try await pair.accept(response.transport.sdp)
                try Task.checkCancellation()
                guard pair.caller.receivers.contains(where: { $0.track is RTCAudioTrack }) else {
                    throw PipPeer.Failure.setup
                }
                mediaReady = true
                #if DEBUG && LOCAL_PIP
                guard response.session.id == pair.id else { throw PipPeer.Failure.setup }
                if LocalService.fault != .manualStart {
                    try pair.send(#"{"type":"session.started"}"#, on: pair.server.channel)
                }
                #endif
                startMediaIfReady()
            } catch {
                guard !Task.isCancelled, attempt == id else { return }
                if let error = error as? APIError, error.status == 401 || error.status == 403 {
                    end()
                    model.handleAuthorization(error)
                } else if case PipPeer.Failure.timeout = error {
                    disconnect("Connection timed out. Try again.")
                } else {
                    disconnect((error as? APIError)?.message)
                }
            }
        }
    }

    // The remote started event can arrive before setRemoteDescription returns.
    private func startMediaIfReady() {
        guard mediaReady, duration == nil, let id = attempt, let live,
              live.call.session != nil, live.call.phase != .connecting else { return }
        deadline?.cancel()
        deadline = nil
        peers?.setMicrophone(!live.call.muted)
        audioGate(true)
        let limit = durationLimit
        duration = Task { [weak self] in
            do { try await Task.sleep(for: limit) } catch { return }
            guard let self, self.attempt == id else { return }
            self.disconnect("Call time limit reached. Start another call when ready.")
        }
    }

    func toggleMute() {
        guard let live else { return }
        live.toggleMute()
        if duration != nil { peers?.setMicrophone(!live.call.muted) }
    }

    #if DEBUG && LOCAL_PIP
    private var timestamp = 0

    func ask(_ question: String) {
        guard live?.call.phase == .listening, live?.call.muted == false else { return }
        transcript(question, user: true)
    }

    private func transcript(_ text: String, user: Bool) {
        guard let peers else { return }
        timestamp += 3000
        do {
            let event = try JSONSerialization.data(withJSONObject: [
                "type": user ? "session.input_transcript.delta" : "session.output_transcript.delta",
                "delta": text,
                "start_ms": timestamp, "end_ms": timestamp + 500
            ] as [String: Any])
            try peers.send(String(decoding: event, as: UTF8.self), on: peers.server.channel)
            guard user else { return }
            try peers.send(#"{"type":"session.delegation.created","delegation":{"target":"client","id":"\#(UUID())"}}"#,
                           on: peers.server.channel)
        } catch { disconnect() }
    }

    #endif

    private func disconnect(_ message: String? = nil) {
        end()
        failure = message ?? "Couldn’t connect to Pip. Try again."
    }

    func end() {
        attempt = nil
        observers.removeAll()
        setup?.cancel()
        setup = nil
        duration?.cancel()
        duration = nil
        mediaReady = false
        peers?.setMicrophone(false)
        if peers != nil { audioGate(false) }
        live?.end()
        live = nil
        deadline?.cancel()
        deadline = nil
        if let lease {
            MicrophoneCoordinator.shared.release(lease) {
                #if DEBUG && LOCAL_PIP
                LocalService.peers = nil
                #endif
                peers?.close()
                peers = nil
            }
        }
        lease = nil
    }
}
