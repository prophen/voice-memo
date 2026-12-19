import AVFoundation
import XCTest
import ThoughtjarCore

final class LocalLifecycleTests: XCTestCase {
    func testHeadsetHandoffAndSpeakerFallback() {
        for reason in [AVAudioSession.RouteChangeReason.routeConfigurationChange, .oldDeviceUnavailable, .newDeviceAvailable] {
            XCTAssertFalse(LocalCall.lostRoute(reason, previous: [.bluetoothHFP], current: [.headphones]))
            XCTAssertTrue(LocalCall.lostRoute(reason, previous: [.bluetoothHFP], current: [.builtInSpeaker]))
            XCTAssertTrue(LocalCall.lostRoute(reason, previous: [.headphones], current: [.bluetoothLE, .builtInSpeaker]))
        }
        XCTAssertFalse(LocalCall.lostRoute(.oldDeviceUnavailable, previous: [], current: [.bluetoothA2DP]))
        XCTAssertTrue(LocalCall.lostRoute(.oldDeviceUnavailable, previous: [], current: []))
        XCTAssertTrue(LocalCall.lostRoute(.noSuitableRouteForCategory, previous: [], current: [.headphones]))
    }

    @MainActor
    func testInterruptionDuringLookupAndHeadsetLoss() async throws {
        let center = NotificationCenter()
        let call = LocalCall(notifications: center)
        defer { call.end() }
        func interrupt(_ type: AVAudioSession.InterruptionType) {
            center.post(name: AVAudioSession.interruptionNotification, object: nil,
                        userInfo: [AVAudioSessionInterruptionTypeKey: type.rawValue])
        }
        func route(_ reason: AVAudioSession.RouteChangeReason) {
            center.post(name: AVAudioSession.routeChangeNotification, object: nil,
                        userInfo: [AVAudioSessionRouteChangeReasonKey: reason.rawValue])
        }

        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let old = try XCTUnwrap(call.live)
        interrupt(.ended)
        route(.newDeviceAvailable)
        route(.categoryChange)
        call.ask("When is pottery class?")
        try await waitFor { old.call.phase == .thinking }
        old.setMinimized(true)
        interrupt(.began)
        interrupt(.began)
        try await waitFor { call.live == nil }
        XCTAssertNil(old.call.session)
        XCTAssertTrue(old.captions.isEmpty)
        XCTAssertNil(LocalService.peers)
        let interruption = try XCTUnwrap(call.failure)

        let mic = MicrophoneCoordinator.shared
        let memo = try await mic.start(.memo) {}
        interrupt(.ended)
        route(.oldDeviceUnavailable)
        call.sceneChanged(.background)
        call.sceneChanged(.active)
        await Task.yield()
        XCTAssertNil(call.live)
        XCTAssertEqual(call.failure, interruption, "Foregrounding must not attempt a new call")
        var released = false
        mic.release(memo) { released = true }
        XCTAssertTrue(released)

        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        XCTAssertTrue(old.call.turns.isEmpty)
        call.live?.toggleMute()
        route(.noSuitableRouteForCategory)
        try await waitFor { call.live == nil }
        XCTAssertNil(LocalService.peers)
        let next = try await mic.start(.memo) {}
        defer { mic.release(next) {} }
        // Outlast the fixture's 900 ms lookup.
        try await Task.sleep(for: .seconds(1))
        XCTAssertNil(call.live)
        XCTAssertTrue(old.captions.isEmpty)
        XCTAssertTrue(old.call.turns.isEmpty)
    }

    @MainActor
    func testSceneExitAndRouteDeliveryAcrossRestart() async throws {
        let center = NotificationCenter()
        let call = LocalCall(notifications: center)
        defer { call.end() }
        call.start()
        call.sceneChanged(.inactive)
        call.sceneChanged(.active)
        await Task.yield()
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)

        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let loss = Notification(name: AVAudioSession.routeChangeNotification, userInfo: [
            AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.noSuitableRouteForCategory.rawValue
        ])
        center.post(loss)
        let delayed = loss
        call.sceneChanged(.background)
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)
        call.sceneChanged(.active)
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        // A loss delivered now has no creation time or call identity.
        center.post(delayed)
        try await waitFor { call.live == nil }
        XCTAssertNil(LocalService.peers)

        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        center.post(name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
        try await waitFor { call.live == nil }
    }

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
