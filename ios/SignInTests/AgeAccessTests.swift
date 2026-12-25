import XCTest
#if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
import ThoughtjarCore
#endif
@testable import Thoughtjar

final class AgeAccessTests: XCTestCase {
    #if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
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
        XCTAssertEqual(result, .allowed)
    }

    @MainActor
    func testRequiredAgeBrackets() async {
        for minimum in [nil, 13, 16, 17, 18, 21] as [Int?] {
            let result = await AgeAccess.evaluate { true } requestLowerBound: { minimum }
            XCTAssertEqual(result, (minimum ?? 0) >= 18 ? .allowed : .needsAdult)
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
        let declined = await AgeAccess.evaluate { true } requestLowerBound: { throw CancellationError() }
        XCTAssertEqual(declined, .unavailable)
    }
}
