@preconcurrency import WebRTC

// Both ends live here; no signaling service or external ICE servers.
@MainActor
final class LocalPeers: PipPeer {
    private struct Offer: Codable {
        let sdp: String
        let voice: String
    }

    private struct Answer: Codable {
        struct Transport: Codable { let sdp: String }
        let transport: Transport
    }

    let id = UUID().uuidString
    let server = Events()
    private(set) var callee: RTCPeerConnection!
    private(set) var offerSize = 0
    private(set) var receivedVoice = ""

    override init() throws {
        try super.init()
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        callee = factory.peerConnection(with: config, constraints: constraints, delegate: server)
        let track = factory.audioTrack(withTrackId: UUID().uuidString)
        track.isEnabled = false
        guard callee?.add(track, streamIds: ["pip"]) != nil else {
            close()
            throw Failure.setup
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

    func answer(_ sdp: String) async throws -> String {
        try await callee.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: sdp))

        let answer = try await callee.answer(for: constraints)
        try await callee.setLocalDescription(answer)
        try await wait { callee.iceGatheringState == .complete }
        guard let reply = callee.localDescription?.sdp else { throw Failure.setup }
        return reply
    }

    override func accept(_ sdp: String) async throws {
        try await super.accept(sdp)
        try await wait { server.channel?.readyState == .open }
    }

    override func close() {
        server.receive = nil
        server.channel?.close()
        callee?.close()
        super.close()
    }
}
