import Foundation
import ThoughtjarCore

private final class AccountControlFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        // Only these paths are permitted while suspended; any content access fails the check.
        let path = request.url!.path
        precondition(["/api/mobile/v1/age-access", "/api/mobile/v1/logout"].contains(path))
        precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic.test.token")
        let json = path.hasSuffix("logout") ? #"{"ok":true}"# : #"{"restricted":true}"#
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor func ageAccessChecks() async throws {
    let cases: [(Int?, AgeAccess)] = [(nil, .under13), (13, .teen13To15), (16, .teen16To17), (17, .teen16To17), (18, .adult)]
    for (lower, expected) in cases {
        let result = await AgeAccess.evaluate(requiresRange: { true }, requestLowerBound: { lower })
        try check(result == expected && result.cloudEligible == (expected == .adult))
    }
    let outside = await AgeAccess.evaluate(requiresRange: { false }, requestLowerBound: { fatalError("Asked for unrequired signal") })
    try check(outside == .notRequired)
    let declined = await AgeAccess.evaluate(requiresRange: { true }, requestLowerBound: { throw AgeAccess.SharingError.declined })
    let unavailable = await AgeAccess.evaluate(requiresRange: { throw URLError(.notConnectedToInternet) }, requestLowerBound: { fatalError("Unexpected request") })
    try check(declined == .declined && unavailable == .unavailable && !AgeAccess.unsupported.cloudEligible)
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let privateRoot = root.appendingPathComponent("private")
    let library = try DeviceOnlyRecordings(root: privateRoot)
    // Synthetic local media only: there is no real microphone or account in this check.
    let audio = Data([1, 2, 3, 4])
    let (item, _) = try library.store.startRecording(ownerID: DeviceOnlyRecordings.owner, server: DeviceOnlyRecordings.origin) { file in try audio.write(to: file) }
    var saved = item; saved.phase = .pending; saved.durationMs = 1000; try library.store.save(saved)
    let reopened = try DeviceOnlyRecordings(root: privateRoot)
    try check(try reopened.recordings().map(\.id) == [saved.id])
    try check(try Data(contentsOf: reopened.playbackURL(saved)!) == audio)
    let cloud = try RecordingStore(root: root.appendingPathComponent("account"))
    try check(try cloud.recordings(ownerID: "existing-account", server: "https://example.invalid").isEmpty)
    try check(try cloud.recordings(ownerID: DeviceOnlyRecordings.owner, server: DeviceOnlyRecordings.origin).isEmpty)
    let other = LocalRecording(ownerID: "existing-account", server: "https://example.invalid")
    try check(reopened.playbackURL(other) == nil)
    try reopened.delete(saved); try check(try reopened.recordings().isEmpty)
    let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [AccountControlFixture.self]
    let api = try APIClient(baseURL: URL(string: "https://example.invalid")!, token: "synthetic.test.token", session: URLSession(configuration: config))
    api.accessSuspended = true; api.processingAllowed = true
    try await api.reportMinorAgeBand(.teen13To15)
    let restricted = try await api.ageRestricted()
    try check(restricted)
    do { _ = try await api.account(); throw CheckFailure("Content request reached the network") } catch is CancellationError {}
    do { _ = try await api.plan(); throw CheckFailure("Purchase request reached the network") } catch is CancellationError {}
    try await api.logout()
    print("Passed age bracket, independent private storage/reopen, account isolation and suspended account-only API checks.")
}
