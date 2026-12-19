#if DEBUG && LOCAL_PIP
import Foundation
import Observation
import ThoughtjarCore
@preconcurrency import WebRTC

@MainActor @Observable final class LocalCall {
    private static let initializeSSL = RTCInitializeSSL()
    private(set) var live: PipLiveConversation?
    private(set) var failure: String?
    var voice = PipVoice.marin
    private var peers: LocalPeers?
    private var lease: MicrophoneCoordinator.Lease?
    private var service: URLSession?
    private var setup: Task<Void, Never>?
    private var timestamp = 0

    func start() {
        guard setup == nil, live == nil else { return }
        failure = nil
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
                let config = URLSessionConfiguration.ephemeral
                config.protocolClasses = [LocalService.self]
                let session = URLSession(configuration: config)
                service = session
                let client = try APIClient(baseURL: URL(string: "https://local.invalid")!,
                                           token: pair.id, session: session)
                let conversation = PipLiveConversation(voice: voice, client: client) { [weak pair] data in
                    guard let pair else { return }
                    try? pair.send(String(decoding: data, as: UTF8.self), on: pair.events)
                }
                live = conversation
                pair.client.receive = { [weak self, weak conversation] data in
                    guard let conversation, self?.live === conversation else { return }
                    conversation.receive(data)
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
                try await pair.wait { conversation.call.phase == .listening }
            } catch {
                if !Task.isCancelled { disconnect((error as? APIError)?.message) }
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
        setup?.cancel()
        setup = nil
        live?.end()
        live = nil
        service?.invalidateAndCancel()
        service = nil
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
