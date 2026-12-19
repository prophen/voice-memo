import AVFoundation
import XCTest
@preconcurrency import WebRTC
import ThoughtjarCore

final class LocalLifecycleTests: XCTestCase {
    @MainActor
    func testPermissionAndTrackGatesWithoutOpeningDeviceAudio() async throws {
        let model = AppModel()
        let call = model.pipCall
        defer { call.end(); LocalService.fault = nil }
        var gate: [Bool] = []
        call.audioGate = { gate.append($0) }
        call.requestPermission = { false }
        call.start()
        try await waitFor { call.failure != nil }
        XCTAssertNil(LocalService.peers)
        XCTAssertFalse(model.audioBlocked)
        XCTAssertTrue(gate.isEmpty)

        LocalService.fault = .manualStart
        call.requestPermission = { true }
        call.voice = .cedar
        call.start()
        call.voice = .marin
        XCTAssertTrue(model.audioBlocked)
        try await waitFor { LocalService.peers?.server.channel?.readyState == .open }
        let peer = try XCTUnwrap(LocalService.peers)
        let live = try XCTUnwrap(call.live)
        XCTAssertEqual(live.call.voice, "cedar")
        XCTAssertFalse(peer.microphone.isEnabled)
        XCTAssertTrue(gate.isEmpty)
        call.toggleMute()
        try peer.send(#"{"type":"session.started"}"#, on: peer.server.channel)
        try await waitFor { gate == [true] }
        XCTAssertEqual(live.call.phase, .listening)
        XCTAssertEqual(gate, [true])
        XCTAssertFalse(peer.microphone.isEnabled)
        XCTAssertFalse(RTCAudioSession.sharedInstance().isAudioEnabled)
        call.toggleMute()
        XCTAssertTrue(peer.microphone.isEnabled)
        live.setMinimized(true)
        model.playback.toggleSample()
        XCTAssertNil(model.playback.item)
        let filter = MemoFilter(search: "pottery")
        await model.browse(filter)
        XCTAssertEqual(model.library.filter, filter)
        XCTAssertFalse(model.library.failed)
        XCTAssertTrue(model.audioBlocked)
        call.toggleMute()
        XCTAssertFalse(peer.microphone.isEnabled)
        call.toggleMute()
        let remote = try XCTUnwrap(peer.caller.receivers.compactMap { $0.track as? RTCAudioTrack }.first)
        live.interrupt()
        XCTAssertFalse(remote.isEnabled)
        call.ask("When is pottery class?")
        try await waitFor { remote.isEnabled }
        call.end()
        XCTAssertFalse(peer.microphone.isEnabled)
        XCTAssertFalse(model.audioBlocked)
        XCTAssertEqual(gate, [true, false])
        XCTAssertNil(LocalService.peers)
        XCTAssertFalse(RTCAudioSession.sharedInstance().isAudioEnabled)
    }

    @MainActor
    func testTimedEndReleasesDeviceAndIgnoresLateEvents() async throws {
        let model = AppModel()
        let call = model.pipCall
        defer { call.end() }
        call.durationLimit = .milliseconds(400)
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let peer = try XCTUnwrap(LocalService.peers)
        let deliver = try XCTUnwrap(peer.client.receive)
        try await waitFor { !call.active }
        deliver(Data(#"{"type":"session.started"}"#.utf8))
        XCTAssertNil(call.live)
        XCTAssertNotNil(call.failure)
        XCTAssertFalse(peer.microphone.isEnabled)
        let memo = try await MicrophoneCoordinator.shared.start(.memo) {}
        MicrophoneCoordinator.shared.release(memo) {}
    }

    @MainActor
    func testSessionChangeClearsPendingMemoBeforePlaybackStarts() throws {
        let model = AppModel()
        let api = try XCTUnwrap(model.api)
        let notify = try XCTUnwrap(api.authorizationChanged)
        let tone = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "tone", withExtension: "webm"))
        let id = UUID()
        let playback = model.playback
        defer { playback.stop(clearCache: true) }
        playback.toggle(.memo(id), local: tone, api: api, owner: "practice") { _ in
            XCTFail("Cancelled playback should not report an error")
        }
        XCTAssertEqual(playback.memoID, id)
        XCTAssertTrue(playback.loading)

        // Notify before yielding the main actor, without changing accounts.
        notify()
        XCTAssertNil(playback.item)
        XCTAssertFalse(playback.loading)
        XCTAssertFalse(playback.playing)
        XCTAssertNil(playback.error)
        XCTAssertEqual(playback.elapsed, 0)
        XCTAssertEqual(playback.duration, 0)
    }

    func testHeadsetHandoffAndSpeakerFallback() {
        for reason in [AVAudioSession.RouteChangeReason.routeConfigurationChange, .oldDeviceUnavailable, .newDeviceAvailable] {
            XCTAssertFalse(PipCallController.lostRoute(reason, previous: [.bluetoothHFP], current: [.headphones]))
            XCTAssertTrue(PipCallController.lostRoute(reason, previous: [.bluetoothHFP], current: [.builtInSpeaker]))
            XCTAssertTrue(PipCallController.lostRoute(reason, previous: [.headphones], current: [.bluetoothLE, .builtInSpeaker]))
        }
        XCTAssertFalse(PipCallController.lostRoute(.oldDeviceUnavailable, previous: [], current: [.bluetoothA2DP]))
        XCTAssertTrue(PipCallController.lostRoute(.oldDeviceUnavailable, previous: [], current: []))
        XCTAssertTrue(PipCallController.lostRoute(.noSuitableRouteForCategory, previous: [], current: [.headphones]))
    }

    @MainActor
    func testInterruptionDuringLookupAndHeadsetLoss() async throws {
        let center = NotificationCenter()
        let model = AppModel()
        let call = model.pipCall
        call.notifications = center
        defer { model.pipCall.end() }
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
        let model = AppModel()
        let call = model.pipCall
        call.notifications = center
        defer { model.pipCall.end() }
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
        let model = AppModel()
        let call = model.pipCall
        defer { model.pipCall.end() }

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

    @MainActor
    func testStalledOfferReleasesRecorderAndRequiresExplicitRetry() async throws {
        let model = AppModel()
        let call = model.pipCall
        defer { model.pipCall.end(); LocalService.fault = nil }
        LocalService.fault = .stall
        call.connectionTimeout = .seconds(2)
        call.start()
        try await waitFor { LocalService.stalled }
        let old = try XCTUnwrap(call.live)
        XCTAssertEqual(old.call.phase, .connecting)
        try await waitFor { call.failure != nil && !LocalService.stalled }
        XCTAssertEqual(call.failure, "Connection timed out. Try again.")
        XCTAssertNil(old.call.session)
        XCTAssertNil(LocalService.peers)
        XCTAssertNil(call.live)
        let mic = MicrophoneCoordinator.shared
        let recording = try await mic.start(.memo) {}
        call.end()
        var released = false
        mic.release(recording) { released = true }
        XCTAssertTrue(released)

        LocalService.fault = nil
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        try await Task.sleep(for: .milliseconds(2100))
        XCTAssertEqual(call.live?.call.phase, .listening)
        XCTAssertNil(call.failure)
    }

    @MainActor
    func testExpiredSetupAndForbiddenLookupClearAppSession() async throws {
        let model = AppModel()
        let call = model.pipCall
        defer { model.pipCall.end(); LocalService.fault = nil }
        LocalService.fault = .expired
        call.start()
        try await waitFor { model.account == nil }
        XCTAssertNil(model.api?.token)
        XCTAssertNil(LocalService.peers)
        XCTAssertNil(call.live)
        call.start()
        XCTAssertNil(call.live)
        XCTAssertNotNil(call.failure)

        model.signInSample("second")
        XCTAssertNil(call.live)
        LocalService.fault = .forbiddenLookup
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let old = try XCTUnwrap(call.live)
        call.ask("When is pottery class?")
        try await waitFor { old.call.phase == .thinking }
        old.setMinimized(true)
        try await waitFor { model.account == nil }
        XCTAssertNil(model.api?.token)
        XCTAssertNil(LocalService.peers)
        XCTAssertNil(call.live)
        XCTAssertTrue(old.captions.isEmpty)
        XCTAssertTrue(old.call.turns.isEmpty)
        XCTAssertFalse(old.call.minimized)
        let mic = MicrophoneCoordinator.shared
        let recording = try await mic.start(.memo) {}
        defer { mic.release(recording) {} }
        model.signInSample("third")
        call.start()
        try await waitFor { call.failure != nil }
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)
    }

    @MainActor
    func testRefreshRevocationDuringSetupCannotEndNewAccountCall() async throws {
        let model = AppModel()
        let call = model.pipCall
        defer { model.pipCall.end(); LocalService.fault = nil }
        LocalService.fault = .stall
        call.start()
        try await waitFor { LocalService.stalled }
        LocalService.fault = .expired
        await model.refresh()
        XCTAssertNil(model.account)
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)
        LocalService.fault = nil
        model.signInSample("new")
        XCTAssertNil(call.live)
        call.start()
        try await waitFor { !LocalService.stalled && call.live?.call.phase == .listening }
        XCTAssertEqual(model.account?.id, "new")
        XCTAssertNil(call.failure)
    }

    @MainActor
    func testLogoutAndTokenReplacementDiscardPendingAnswers() async throws {
        let model = AppModel()
        let call = model.pipCall
        defer { model.pipCall.end() }
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let old = try XCTUnwrap(call.live)
        call.ask("When is pottery class?")
        try await waitFor { old.call.turns.last?.sources.first?.id == "pottery" }
        call.ask("Where is it?")
        try await waitFor { old.call.phase == .thinking }
        await model.logout()
        XCTAssertNil(model.account)
        XCTAssertNil(model.api?.token)
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)
        XCTAssertTrue(old.call.turns.isEmpty)
        XCTAssertTrue(old.captions.isEmpty)

        model.signInSample("other")
        XCTAssertNil(call.live)
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        let other = try XCTUnwrap(call.live)
        call.ask("When is choir rehearsal?")
        try await waitFor { other.call.phase == .thinking }
        let token = model.api?.token
        model.api?.token = nil
        model.api?.token = token
        XCTAssertNil(call.live)
        XCTAssertNil(LocalService.peers)
        call.start()
        try await waitFor { call.live?.call.phase == .listening }
        call.ask("When is choir rehearsal?")
        try await waitFor { call.live?.call.turns.last?.sources.first?.id == "choir" }
        XCTAssertEqual(call.live?.call.turns.count, 1)
        XCTAssertTrue(old.call.turns.isEmpty && old.captions.isEmpty)
        XCTAssertTrue(other.call.turns.isEmpty && other.captions.isEmpty)
        XCTAssertEqual(model.account?.id, "other")
    }
}
