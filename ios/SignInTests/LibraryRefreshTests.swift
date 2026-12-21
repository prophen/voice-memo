#if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
import XCTest
import ThoughtjarCore
@testable import Thoughtjar

private final class ConfirmedClosure: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard let url = request.url, url.path == "/api/mobile/v1/deletion-receipt",
              request.httpMethod == "POST", request.value(forHTTPHeaderField: "Authorization") == nil else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"confirmed":true}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class LibraryRefreshTests: XCTestCase {
    @MainActor
    func testLostDeletionResponseRecoversAfterSignedOutRelaunch() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try RecordingStore(root: folder)
        let account = OfflineAudioExport.account
        let api = OfflineAudioExport.makeClient()
        let server = api.baseURL.absoluteString
        let mine = LocalRecording(ownerID: account.id, server: server)
        let other = LocalRecording(ownerID: "other", server: server)
        for item in [mine, other] {
            try store.save(item)
            try Data([1]).write(to: store.audioURL(item))
        }
        // This fixture refuses both the original POST and immediate receipt lookup.
        let model = AppModel(offlineAPI: api, account: account, store: store)
        await model.deleteAccount(password: "synthetic-password")
        XCTAssertNotNil(model.deletionError)
        XCTAssertNil(model.message)
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.audioURL(mine).path))
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ConfirmedClosure.self]
        let signedOut = try APIClient(baseURL: api.baseURL, session: URLSession(configuration: config))
        let reopened = AppModel(offlineAPI: signedOut, account: account, store: try RecordingStore(root: folder))
        reopened.account = nil
        await reopened.refresh()
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.audioURL(mine).path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.audioURL(other).path))
        XCTAssertFalse(try FileManager.default.contentsOfDirectory(atPath: folder.path).contains { $0.hasSuffix(".closure") })
    }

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
