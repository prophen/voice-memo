import ThoughtjarCore
import WebRTC
import XCTest

final class LiveSpikeTests: XCTestCase {
    @MainActor
    func testLocalTalkToPip() async throws {
        RTCInitializeSSL()
        defer { RTCCleanupSSL() }
        let peers = try LocalPeers()
        defer { peers.close() }
        try await peers.connect(voice: "cedar")
        let sdp = try XCTUnwrap(peers.caller.localDescription?.sdp)
        XCTAssertTrue(sdp.hasPrefix("v=0"))
        XCTAssertTrue(sdp.contains("m=audio"))
        XCTAssertTrue(sdp.contains("m=application"))
        XCTAssertTrue(sdp.contains("a=candidate:"))
        XCTAssertLessThanOrEqual(sdp.utf16.count, 60000)
        XCTAssertLessThanOrEqual(peers.offerSize, 65000)
        XCTAssertEqual(peers.receivedVoice, "cedar")
        let remote = try XCTUnwrap(peers.server.channel)
        XCTAssertEqual(remote.label, "oai-events")
        XCTAssertTrue(peers.caller.receivers.contains { $0.track is RTCAudioTrack })
        XCTAssertFalse(RTCAudioSession.sharedInstance().isAudioEnabled)

        var call = PipCall()
        call.start(voice: "Cedar")
        let session = try XCTUnwrap(call.session)
        var deliveries = 0
        peers.client.receive = { data in
            call.receive(data, from: session)
            deliveries += 1
        }

        // Wait for delivery even when the expected effect is no state change.
        func deliver(_ packet: String) async throws {
            let count = deliveries
            try peers.send(packet, on: remote)
            try await peers.wait { deliveries == count + 1 }
        }

        try await deliver("invalid")
        try await deliver(#"{"type":"unknown"}"#)
        XCTAssertEqual(call.phase, .connecting)
        try await deliver(SampleReply.started)
        XCTAssertEqual(call.phase, .listening)
        call.ask("When?", session: session)
        let first = SampleReply.packets(turn: try XCTUnwrap(call.turns.last?.id))
        try await deliver(first[0])
        try await deliver(first[1])
        XCTAssertEqual(call.phase, .speaking)
        XCTAssertEqual(call.turns.last?.sources.first?.title, "Weekend plans")
        XCTAssertEqual(call.turns.last?.caption, "Your class")
        call.interrupt()
        try await deliver(first[2])
        XCTAssertEqual(call.phase, .listening)
        XCTAssertEqual(call.turns.last?.caption, "Your class")

        call.ask("Again?", session: session)
        let next = SampleReply.packets(turn: try XCTUnwrap(call.turns.last?.id))
        try await deliver(next[0])
        try await deliver(first[3])
        XCTAssertEqual(call.phase, .speaking)
        XCTAssertEqual(call.turns.last?.caption, "")
        try await deliver(next[3])
        XCTAssertEqual(call.turns.last?.caption, "Your class starts Saturday at ten.")
        XCTAssertEqual(call.phase, .listening)

        call.ask("Once more?", session: session)
        let last = SampleReply.packets(turn: try XCTUnwrap(call.turns.last?.id))
        try await deliver(last[0])
        try await deliver(SampleReply.close)
        try await deliver(last[3])
        XCTAssertEqual(call.phase, .ended)
        XCTAssertNil(call.session)
        XCTAssertTrue(call.turns.isEmpty)
        call.start(voice: "Marin")
        try await deliver(SampleReply.started)
        try await deliver(SampleReply.close)
        XCTAssertEqual(call.phase, .connecting)
        XCTAssertEqual(call.voice, "Marin")
        call.end()

        var reply: Data?
        peers.server.receive = { reply = $0 }
        try peers.send(SampleReply.close, on: peers.events)
        try await peers.wait { reply != nil }
        XCTAssertEqual(reply, Data(SampleReply.close.utf8))
        peers.events.close()
        try await peers.wait { remote.readyState == .closed }
        peers.close()
        XCTAssertEqual(peers.caller.signalingState, .closed)
        XCTAssertEqual(peers.callee.signalingState, .closed)
        XCTAssertFalse(RTCAudioSession.sharedInstance().isAudioEnabled)
    }
}
