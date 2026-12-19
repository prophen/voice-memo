import WebRTC
import XCTest

// The answering peer stands in for the server. Never send SDP outside this process.
final class LiveSpikeTests: XCTestCase {
    private struct Offer: Codable {
        let sdp: String
        let voice: String
    }

    private struct Answer: Codable {
        struct Transport: Codable { let sdp: String }
        let transport: Transport
    }

    private let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)

    func testLocalTalkToPip() async throws {
        RTCInitializeSSL()
        defer { RTCCleanupSSL() }
        let audio = RTCAudioSession.sharedInstance()
        audio.useManualAudio = true
        audio.isAudioEnabled = false

        let factory = RTCPeerConnectionFactory()
        let server = Events()
        let client = Events()
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        let caller = try XCTUnwrap(factory.peerConnection(with: config, constraints: constraints, delegate: client))
        defer { caller.close() }
        let callee = try XCTUnwrap(factory.peerConnection(with: config, constraints: constraints, delegate: server))
        defer { callee.close() }

        for peer in [caller, callee] {
            let track = factory.audioTrack(withTrackId: UUID().uuidString)
            track.isEnabled = false
            XCTAssertNotNil(peer.add(track, streamIds: ["pip"]))
        }
        let events = try XCTUnwrap(caller.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration()))
        events.delegate = client
        defer { events.close() }

        let offer = try await caller.offer(for: constraints)
        try await caller.setLocalDescription(offer)
        await fulfillment(of: [client.gathered], timeout: 10)
        let sdp = try XCTUnwrap(caller.localDescription?.sdp)
        XCTAssertTrue(sdp.hasPrefix("v=0"))
        XCTAssertTrue(sdp.contains("m=audio"))
        XCTAssertTrue(sdp.contains("m=application"))
        XCTAssertTrue(sdp.contains("a=candidate:"))
        XCTAssertLessThanOrEqual(sdp.utf16.count, 60000)
        let body = try JSONEncoder().encode(Offer(sdp: sdp, voice: "cedar"))
        XCTAssertLessThanOrEqual(body.count, 65000)
        let request = try JSONDecoder().decode(Offer.self, from: body)
        XCTAssertEqual(request.voice, "cedar")
        try await callee.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: request.sdp))

        let answer = try await callee.answer(for: constraints)
        try await callee.setLocalDescription(answer)
        await fulfillment(of: [server.gathered], timeout: 10)
        let response = try JSONEncoder().encode(Answer(transport: .init(sdp: XCTUnwrap(callee.localDescription?.sdp))))
        let result = try JSONDecoder().decode(Answer.self, from: response)
        try await caller.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: result.transport.sdp))
        await fulfillment(of: [server.opened], timeout: 10)
        let remote = try XCTUnwrap(server.channel)
        XCTAssertEqual(remote.label, "oai-events")
        XCTAssertTrue(caller.receivers.contains { $0.track is RTCAudioTrack })
        XCTAssertFalse(audio.isAudioEnabled)

        let started = #"{"type":"session.started"}"#
        XCTAssertTrue(remote.sendData(RTCDataBuffer(data: Data(started.utf8), isBinary: false)))
        await fulfillment(of: [client.received], timeout: 3)
        XCTAssertEqual(client.text, started)
        let close = #"{"type":"session.close"}"#
        XCTAssertTrue(events.sendData(RTCDataBuffer(data: Data(close.utf8), isBinary: false)))
        await fulfillment(of: [server.received], timeout: 3)
        XCTAssertEqual(server.text, close)
        events.close()
        await fulfillment(of: [server.closed], timeout: 3)
        caller.close()
        callee.close()
        XCTAssertEqual(caller.signalingState, .closed)
        XCTAssertEqual(callee.signalingState, .closed)
    }
}

private final class Events: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    let gathered = XCTestExpectation(description: "ICE complete")
    let opened = XCTestExpectation(description: "event channel open")
    let received = XCTestExpectation(description: "text received")
    let closed = XCTestExpectation(description: "event channel closed")
    private(set) var channel: RTCDataChannel?
    private(set) var text: String?

    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCIceGatheringState) {
        if state == .complete { gathered.fulfill() }
    }

    func peerConnection(_ peer: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        channel = dataChannel
        dataChannel.delegate = self
        opened.fulfill()
    }

    func dataChannel(_ channel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary else { return }
        text = String(data: buffer.data, encoding: .utf8)
        received.fulfill()
    }

    func dataChannelDidChangeState(_ channel: RTCDataChannel) {
        if channel.readyState == .closed { closed.fulfill() }
    }

    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCSignalingState) {}
    func peerConnection(_ peer: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peer: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peer: RTCPeerConnection) {}
    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCIceConnectionState) {}
    func peerConnection(_ peer: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peer: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
}
