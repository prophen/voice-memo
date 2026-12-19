#if DEBUG && LOCAL_PIP
import AVFoundation
import Combine
import Observation
import SwiftUI
import ThoughtjarCore
@preconcurrency import WebRTC

@MainActor @Observable final class LocalCall {
    private static let initializeSSL = RTCInitializeSSL()
    private(set) var live: PipLiveConversation?
    private(set) var failure: String?
    var voice = PipVoice.marin
    private var peers: LocalPeers?
    private var lease: MicrophoneCoordinator.Lease?
    weak var model: AppModel?
    var connectionTimeout: Duration = .seconds(15)
    private var deadline: Task<Void, Never>?
    private var setup: Task<Void, Never>?
    private var timestamp = 0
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
                _ = Self.initializeSSL
                let pair = try LocalPeers()
                peers = pair
                LocalService.peers = pair
                let conversation = PipLiveConversation(voice: voice, client: client, authorizationFailed: { [weak self] error in
                    guard let self, self.attempt == id else { return }
                    self.model?.handleAuthorization(error)
                }) { [weak pair] data in
                    guard let pair else { return }
                    try? pair.send(String(decoding: data, as: UTF8.self), on: pair.events)
                }
                live = conversation
                pair.client.receive = { [weak self, weak conversation] data in
                    guard let conversation, self?.live === conversation else { return }
                    conversation.receive(data)
                    if conversation.call.phase == .listening {
                        self?.deadline?.cancel()
                        self?.deadline = nil
                    }
                    if conversation.call.session == nil { self?.end() }
                }
                pair.server.receive = { [weak self, weak pair] data in
                    guard let self, let pair, self.peers === pair,
                          let message = try? JSONDecoder().decode([String: String].self, from: data),
                          message["type"] == "session.commentary.append",
                          let text = message["content"] else { return }
                    self.transcript(text, user: false)
                }
                pair.client.closed = { [weak self, weak pair] in
                    guard let pair, self?.peers === pair else { return }
                    self?.disconnect()
                }
                let offer = try await pair.makeOffer()
                let response = try await client.startPipSession(offer: offer, voice: voice)
                guard response.session.id == pair.id else { throw LocalPeers.Failure.setup }
                try await pair.accept(response.transport.sdp)
                try pair.send(#"{"type":"session.started"}"#, on: pair.server.channel)
            } catch {
                guard !Task.isCancelled, attempt == id else { return }
                if let error = error as? APIError, error.status == 401 || error.status == 403 {
                    model.handleAuthorization(error)
                } else if case LocalPeers.Failure.timeout = error {
                    disconnect("Connection timed out. Try again.")
                } else {
                    disconnect((error as? APIError)?.message)
                }
            }
        }
    }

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

    private func disconnect(_ message: String? = nil) {
        end()
        failure = message ?? "Couldn’t connect local peers. Try again."
    }

    func end() {
        attempt = nil
        observers.removeAll()
        setup?.cancel()
        setup = nil
        live?.end()
        live = nil
        deadline?.cancel()
        deadline = nil
        if let lease {
            MicrophoneCoordinator.shared.release(lease) {
                LocalService.peers = nil
                peers?.close()
                peers = nil
            }
        }
        lease = nil
    }
}

#endif
