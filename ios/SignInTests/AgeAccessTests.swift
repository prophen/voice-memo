import XCTest
import ThoughtjarCore
@testable import Thoughtjar

final class AgeAccessTests: XCTestCase {
    #if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
    @MainActor
    func testDeviceChallengeAndLock() async {
        let gate = LocalListeningAccess()
        let session = UUID()
        await gate.unlock(session: session) { _ in false }
        XCTAssertFalse(gate.isUnlocked(for: session))
        await gate.unlock(session: session) { _ in
            gate.lock()
            return true
        }
        XCTAssertFalse(gate.isUnlocked(for: session))
        await gate.unlock(session: session) { _ in true }
        XCTAssertTrue(gate.isUnlocked(for: session))
        XCTAssertFalse(gate.isUnlocked(for: UUID()))
        gate.lock()
        XCTAssertFalse(gate.isUnlocked(for: session))
    }

    @MainActor
    func testLocalListeningNeedsMatchingSavedSession() throws {
        let api = OfflineAudioExport.makeClient()
        let model = AppModel(offlineAPI: api, account: OfflineAudioExport.account)
        let server = model.server
        let data = Data(#"{"token":"offline-export","user":{"id":"offline-export","email":"fixture@example.invalid","verified":true}}"#.utf8)
        let session = try JSONDecoder().decode(Session.self, from: data)
        try KeychainSession.save(session, server: server)
        defer { try? KeychainSession.clear(server: server) }
        XCTAssertFalse(model.hasSavedListeningSession)
        api.accessSuspended = true
        XCTAssertTrue(model.hasSavedListeningSession)
        api.token = "other"
        XCTAssertFalse(model.hasSavedListeningSession)
        api.token = session.token
        try KeychainSession.clear(server: server)
        XCTAssertFalse(model.hasSavedListeningSession)
    }

    @MainActor
    func testSavedSessionIsPausedUntilAccessResumes() async throws {
        let api = OfflineAudioExport.makeClient()
        api.accessSuspended = true
        do {
            _ = try await api.account()
            XCTFail("Suspended session reached the server")
        } catch is CancellationError {}

        api.accessSuspended = false
        let account = try await api.account()
        XCTAssertEqual(account.id, OfflineAudioExport.account.id)
    }
    #endif

    @MainActor
    func testSkipsAgeRequestOutsideRequiredRegions() async {
        let result = await AgeAccess.evaluate {
            false
        } requestLowerBound: {
            XCTFail("Unexpected age request")
            return nil
        }
        XCTAssertEqual(result, .notRequired)
    }

    @MainActor
    func testRequiredAgeBrackets() async {
        let cases: [(Int?, AgeAccess)] = [(nil, .under13), (13, .teen13To15), (16, .teen16To17), (17, .teen16To17), (18, .adult), (21, .adult)]
        for (minimum, expected) in cases {
            let result = await AgeAccess.evaluate { true } requestLowerBound: { minimum }
            XCTAssertEqual(result, expected)
            XCTAssertEqual(result.cloudEligible, expected == .adult)
        }
    }

    @MainActor
    func testEligibilityAndRangeFailuresRequireRetry() async {
        let eligibility = await AgeAccess.evaluate {
            throw CancellationError()
        } requestLowerBound: {
            XCTFail("Eligibility failed")
            return 18
        }
        XCTAssertEqual(eligibility, .unavailable)
        let failed = await AgeAccess.evaluate { true } requestLowerBound: { throw URLError(.notConnectedToInternet) }
        XCTAssertEqual(failed, .unavailable)
        let declined = await AgeAccess.evaluate { true } requestLowerBound: { throw AgeAccess.SharingError.declined }
        XCTAssertEqual(declined, .declined)
    }
}
