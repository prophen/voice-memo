#if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
import XCTest
@testable import Thoughtjar

final class LibraryRefreshTests: XCTestCase {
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
