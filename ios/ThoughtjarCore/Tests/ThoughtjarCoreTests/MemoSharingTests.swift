import Foundation
import ThoughtjarCore

private final class ShareProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        guard url.path == "/api/mobile/v1/memos/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa/share",
              url.query == nil, request.httpMethod == "POST",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic",
              request.value(forHTTPHeaderField: "Content-Type") == "application/json",
              let body = payload(), body.count == 1, let enabled = body["enabled"] else {
            client?.urlProtocol(self, didFailWithError: CheckFailure("Unexpected share request"))
            return
        }
        let json = switch url.host {
        case "missing.invalid": "{}"
        case "invalid.invalid": #"{"token":"https://other.invalid"}"#
        default: enabled ? #"{"token":"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"}"# : #"{"token":null}"#
        }
        let status = url.host == "denied.invalid" ? 403 : 200
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    private func payload() -> [String: Bool]? {
        if let data = request.httpBody { return try? JSONDecoder().decode([String: Bool].self, from: data) }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        return try? JSONSerialization.jsonObject(with: stream) as? [String: Bool]
    }
}

@MainActor func memoSharingChecks() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [ShareProtocol.self]
    let session = URLSession(configuration: config)
    defer { session.invalidateAndCancel() }
    func client(_ host: String) throws -> APIClient {
        try APIClient(baseURL: URL(string: "https://\(host).invalid")!, token: "synthetic", session: session)
    }
    let fixture = #"""
    {"id":"AAAAAAAA-AAAA-4AAA-AAAA-AAAAAAAAAAAA","createdAt":"today","status":"ready","durationMs":1000,
     "canRetry":false,"title":"Title","summary":"Summary","pullQuote":"Quote","transcript":"Full\nQuote",
     "actions":[{"id":"draft","content":"Private"}],"tags":["Private"]}
    """#
    let memo = try JSONDecoder().decode(Memo.self, from: Data(fixture.utf8))
    let preview = try MemoPreview(memo)
    try check(preview.title == "Title" && preview.summary == "Summary")
    try check(preview.quote == "Quote" && preview.transcript == "Full\nQuote")
    let partial = fixture.replacingOccurrences(of: "transcript", with: "omitted")
    let listItem = try JSONDecoder().decode(Memo.self, from: Data(partial.utf8))
    do { _ = try MemoPreview(listItem); throw CheckFailure("Preview accepted incomplete memo") }
    catch let error as APIError { try check(error.status == 412) }
    let id = try require(UUID(uuidString: memo.id))
    let api = try client("local")
    let url = try await api.setSharing(id: id, enabled: true)
    try check(url?.absoluteString == "https://local.invalid/share/bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb")
    let revoked = try await api.setSharing(id: id, enabled: false)
    try check(revoked == nil)
    for (host, enabled) in [("invalid", true), ("missing", false)] {
        do { _ = try await client(host).setSharing(id: id, enabled: enabled); throw CheckFailure("Invalid share response") }
        catch let error as URLError { try check(error.code == .badServerResponse) }
    }
    do { _ = try await client("denied").setSharing(id: id, enabled: false); throw CheckFailure("Expected refused revocation") }
    catch let error as APIError { try check(error.status == 403) }
}
