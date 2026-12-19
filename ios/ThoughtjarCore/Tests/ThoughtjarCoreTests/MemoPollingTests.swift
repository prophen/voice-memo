import Foundation
import ThoughtjarCore

private let memoID = "00000000-0000-4000-8000-000000000abc"
private let processing = #"{"id":"\#(memoID)","createdAt":"2026-12-01","status":"processing","durationMs":1000,"canRetry":false}"#
private let ready = #"{"id":"\#(memoID)","createdAt":"2026-12-01","status":"ready","durationMs":1000,"canRetry":false,"summary":"Finished elsewhere","transcript":"A synthetic thought."}"#

private final class PollingProtocol: URLProtocol, @unchecked Sendable {
    final class Fixture: @unchecked Sendable {
        private let lock = NSLock()
        private var value = processing
        var payload: String {
            get { lock.withLock { value } }
            set { lock.withLock { value = newValue } }
        }
    }
    static let fixture = Fixture()
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard request.httpMethod == "GET", let url = request.url,
              url.absoluteString == "https://poll.invalid/api/mobile/v1/memos/\(memoID)",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic" else {
            client?.urlProtocol(self, didFailWithError: CheckFailure("Expected only an authenticated memo read"))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(Self.fixture.payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor func memoPollingChecks() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [PollingProtocol.self]
    let api = try APIClient(baseURL: URL(string: "https://poll.invalid")!, token: "synthetic",
                            session: URLSession(configuration: config))
    let id = try require(UUID(uuidString: memoID))
    let initial = try JSONDecoder().decode(Memo.self, from: Data(processing.utf8))
    var memo = initial
    var owner: String? = "alice"
    var statuses: [String] = []
    var waits: [Duration] = []
    var failure: Error?
    PollingProtocol.fixture.payload = processing
    await pollMemoDetail(ownerID: { owner }, current: { memo }, wait: { duration in
        waits.append(duration)
        guard waits.count == 1 else { throw CheckFailure("Unexpected additional poll") }
        PollingProtocol.fixture.payload = ready
    }, refresh: {
        do {
            memo = try await api.memo(id: id)
            statuses.append(memo.status)
        } catch { failure = error; owner = nil }
    })
    if let failure { throw failure }
    try check(statuses == ["processing", "ready"] && waits == [.seconds(4)])
    try check(memo.id == memoID && memo.summary == "Finished elsewhere" && memo.transcript == "A synthetic thought.")

    let completed = memo
    enum Stop: CaseIterable { case ready, signOut, switchAccount, cancel }
    for stop in Stop.allCases {
        owner = "alice"
        memo = initial
        var reads = 0
        var delays = 0
        await pollMemoDetail(ownerID: { owner }, current: { memo }, wait: { _ in
            delays += 1
            guard delays == 1 else { throw CheckFailure("Polling did not stop") }
            switch stop {
            case .ready: memo = completed
            case .signOut: owner = nil
            case .switchAccount: owner = "bob"
            case .cancel: throw CancellationError()
            }
        }, refresh: { reads += 1 })
        try check(reads == 1 && delays == 1)
    }
}
