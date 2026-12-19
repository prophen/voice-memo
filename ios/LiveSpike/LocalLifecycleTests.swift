import XCTest
import ThoughtjarCore

final class LocalLifecycleTests: XCTestCase {
    @MainActor
    private func waitFor(_ predicate: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(20)
        while !predicate() {
            guard ContinuousClock.now < deadline else { throw LocalPeers.Failure.timeout }
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    @MainActor
    func testExclusiveOwnershipAndStaleReplyAfterRestart() async throws {
        let mic = MicrophoneCoordinator.shared
        let call = LocalCall()
        defer { call.end() }

        let recording = try await mic.start(.memo) {}
        call.start()
        try await waitFor { call.failure != nil }
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)
        mic.release(recording) {}

        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let old = try XCTUnwrap(call.live)
        old.setMinimized(true)
        do {
            let unexpected = try await mic.start(.memo) {}
            mic.release(unexpected) {}
            XCTFail("Memo acquired the call's lease")
        } catch is APIError {}
        old.setMinimized(false)
        old.toggleMute()
        call.ask("When is pottery class?")
        old.toggleMute()
        call.ask("When is choir rehearsal?")
        try await waitFor { old.call.phase == .thinking }
        XCTAssertEqual(old.call.turns.last?.question, "When is choir rehearsal?")
        call.end()
        call.end()
        XCTAssertNil(LocalService.peers)
        XCTAssertTrue(old.captions.isEmpty)
        XCTAssertNil(old.call.session)
        let next = try await mic.start(.memo) {}
        mic.release(next) {}

        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        call.ask("When is pottery class?")
        try await waitFor { call.live?.call.turns.last?.caption == "It starts Saturday at ten." }
        XCTAssertEqual(call.live?.call.turns.count, 1)
        XCTAssertTrue(old.call.turns.isEmpty)
        call.ask("Where is it?")
        try await waitFor { call.live?.call.turns.last?.caption == "At Maple Studio." }
        XCTAssertEqual(call.live?.call.turns.last?.sources.first?.id, "pottery")
        try await waitFor { call.live?.captions.last?.isUser == false }
        XCTAssertEqual(call.live?.captions.last?.text, "At Maple Studio.")
        let peers = try XCTUnwrap(LocalService.peers)
        try peers.send(#"{"type":"session.closed"}"#, on: peers.server.channel)
        try await waitFor { call.live == nil }
        XCTAssertNil(LocalService.peers)
        let final = try await mic.start(.memo) {}
        mic.release(final) {}
    }
}
