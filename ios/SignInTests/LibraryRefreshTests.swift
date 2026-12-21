#if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
import XCTest
@testable import Thoughtjar

final class LibraryRefreshTests: XCTestCase {
    @MainActor
    func testProcessingPermissionRequiresOptInAndSurvivesRelaunch() {
        let account = OfflineAudioExport.account
        let api = OfflineAudioExport.makeClient()
        let key = "openAIProcessing.v1." + api.baseURL.absoluteString + "|" + account.id
        let defaults = UserDefaults.standard
        let previous = defaults.object(forKey: key)
        defer { defaults.set(previous, forKey: key) }
        defaults.removeObject(forKey: key)
        let model = AppModel(offlineAPI: api, account: account)
        XCTAssertNil(model.processingChoice)
        XCTAssertFalse(api.processingAllowed)
        model.setProcessingAllowed(true)
        XCTAssertTrue(api.processingAllowed)
        let reopened = AppModel(offlineAPI: OfflineAudioExport.makeClient(), account: account)
        XCTAssertTrue(reopened.processingAllowed)
        reopened.setProcessingAllowed(false)
        XCTAssertEqual(reopened.api?.processingAllowed, false)
        model.account = nil
        XCTAssertFalse(api.processingAllowed)
        model.account = account
        XCTAssertEqual(model.processingChoice, false)
        XCTAssertFalse(api.processingAllowed)
    }

    @MainActor
    func testCancelledGestureStillAwaitsFirstLibraryPage() async {
        let model = AppModel(offlineAPI: OfflineAudioExport.makeClient(), account: OfflineAudioExport.account)
        let gesture = Task { await model.pullToRefresh() }
        // Both tasks use MainActor, so cancellation precedes the first request.
        gesture.cancel()
        await gesture.value

        XCTAssertEqual(model.library.memos.map(\.id), [OfflineAudioExport.memo.id])
        XCTAssertNil(model.refreshWarning)
        XCTAssertFalse(model.library.failed)
        XCTAssertFalse(model.busy)
    }
}
#endif
