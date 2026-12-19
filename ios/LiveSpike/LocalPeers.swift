@preconcurrency import WebRTC

// Both ends live here; no signaling service or external ICE servers.
@MainActor
final class LocalPeers {
    private struct Offer: Codable {
        let sdp: String
        let voice: String
    }

    private struct Answer: Codable {
        struct Transport: Codable { let sdp: String }
        let transport: Transport
    }

    enum Failure: Error { case setup, timeout, send }

    let id = UUID().uuidString
    private let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
    private let factory: RTCPeerConnectionFactory
    let client = Events()
    let server = Events()
    let caller: RTCPeerConnection
    let callee: RTCPeerConnection
    let events: RTCDataChannel
    private(set) var offerSize = 0
    private(set) var receivedVoice = ""

    init() throws {
        let audio = RTCAudioSession.sharedInstance()
        audio.useManualAudio = true
        audio.isAudioEnabled = false
        factory = RTCPeerConnectionFactory()
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        guard let caller = factory.peerConnection(with: config, constraints: constraints, delegate: client),
              let callee = factory.peerConnection(with: config, constraints: constraints, delegate: server),
              let channel = caller.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration())
        else { throw Failure.setup }
        self.caller = caller
        self.callee = callee
        events = channel
        events.delegate = client
        for peer in [caller, callee] {
            let track = factory.audioTrack(withTrackId: UUID().uuidString)
            track.isEnabled = false
            guard peer.add(track, streamIds: ["pip"]) != nil else {
                close()
                throw Failure.setup
            }
        }
    }

    func connect(voice: String) async throws {
        let sdp = try await makeOffer()
        let body = try JSONEncoder().encode(Offer(sdp: sdp, voice: voice))
        offerSize = body.count
        let request = try JSONDecoder().decode(Offer.self, from: body)
        receivedVoice = request.voice
        let reply = try await answer(request.sdp)
        let response = try JSONEncoder().encode(Answer(transport: .init(sdp: reply)))
        let result = try JSONDecoder().decode(Answer.self, from: response)
        try await accept(result.transport.sdp)
    }

    func makeOffer() async throws -> String {
        let offer = try await caller.offer(for: constraints)
        try await caller.setLocalDescription(offer)
        try await wait { caller.iceGatheringState == .complete }
        guard let sdp = caller.localDescription?.sdp else { throw Failure.setup }
        return sdp
    }

    func answer(_ sdp: String) async throws -> String {
        try await callee.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: sdp))

        let answer = try await callee.answer(for: constraints)
        try await callee.setLocalDescription(answer)
        try await wait { callee.iceGatheringState == .complete }
        guard let reply = callee.localDescription?.sdp else { throw Failure.setup }
        return reply
    }

    func accept(_ sdp: String) async throws {
        try await caller.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp))
        try await wait { events.readyState == .open && server.channel?.readyState == .open }
    }

    func wait(until ready: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(10)
        while !ready() {
            guard ContinuousClock.now < deadline else { throw Failure.timeout }
            try await Task.sleep(for: .milliseconds(20))
        }
        try Task.checkCancellation()
    }

    func send(_ text: String, on channel: RTCDataChannel?) throws {
        guard channel?.sendData(RTCDataBuffer(data: Data(text.utf8), isBinary: false)) == true
        else { throw Failure.send }
    }

    func close() {
        client.receive = nil
        client.closed = nil
        server.receive = nil
        events.close()
        server.channel?.close()
        caller.close()
        callee.close()
    }
}

final class Events: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate, @unchecked Sendable {
    @MainActor private(set) var channel: RTCDataChannel?
    @MainActor var receive: ((Data) -> Void)?
    @MainActor var closed: (() -> Void)?

    func peerConnection(_ peer: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        dataChannel.delegate = self
        DispatchQueue.main.async { self.channel = dataChannel }
    }

    func dataChannel(_ channel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary else { return }
        let data = buffer.data
        DispatchQueue.main.async { self.receive?(data) }
    }

    func dataChannelDidChangeState(_ channel: RTCDataChannel) {
        if channel.readyState == .closed {
            DispatchQueue.main.async { self.closed?() }
        }
    }

    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCIceGatheringState) {}
    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCSignalingState) {}
    func peerConnection(_ peer: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peer: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peer: RTCPeerConnection) {}
    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCIceConnectionState) {}
    func peerConnection(_ peer: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peer: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
}
