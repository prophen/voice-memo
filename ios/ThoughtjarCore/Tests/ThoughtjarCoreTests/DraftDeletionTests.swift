import Foundation
import ThoughtjarCore

private final class DraftProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let path = "/api/mobile/v1/memos/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa/drafts/bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
        guard request.url?.path == path, request.url?.query == nil, request.httpMethod == "DELETE",
              request.httpBody == nil, request.httpBodyStream == nil,
              request.value(forHTTPHeaderField: "Authorization") == "Bearer test-token" else {
            client?.urlProtocol(self, didFailWithError: CheckFailure("Unexpected draft request"))
            return
        }
        let url = request.url!
        let status = url.host == "missing.invalid" ? 404 : 200
        let body = url.host == "failed.invalid" ? #"{"ok":false}"# : #"{"ok":true}"#
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

@MainActor func draftDeletionChecks() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [DraftProtocol.self]
    let session = URLSession(configuration: config)
    func client(_ host: String) throws -> APIClient {
        try APIClient(baseURL: URL(string: "https://\(host).invalid")!, token: "test-token", session: session)
    }
    let memo = try JSONDecoder().decode(Memo.self, from: Data(#"""
    {"id":"AAAAAAAA-AAAA-4AAA-AAAA-AAAAAAAAAAAA","createdAt":"today","status":"ready","durationMs":1000,
     "canRetry":false,"transcript":"Keep my memo","actions":[
        {"id":"cccccccc-cccc-4ccc-cccc-cccccccccccc","kind":"todo","content":"Keep"},
        {"id":"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb","kind":"todo","content":"Remove"}
    ]}
    """#.utf8))
    let selected = try require(memo.savedDrafts.last)
    do { _ = try await client("missing").deleteDraft(selected, from: memo); throw CheckFailure("Expected missing memo") }
    catch let error as APIError { try check(error.status == 404) }
    do { _ = try await client("failed").deleteDraft(selected, from: memo); throw CheckFailure("Expected rejected deletion") }
    catch let error as URLError { try check(error.code == .badServerResponse) }
    let api = try client("success")
    let updated = try await api.deleteDraft(selected, from: memo)
    try check(memo.savedDrafts.count == 2 && updated.savedDrafts.count == 1)
    try check(updated.id == memo.id && updated.transcript == memo.transcript)
    try check(updated.savedDrafts.selectedDraft(id: selected.id)?.content == "Keep")
    do { _ = try await api.deleteDraft(selected, from: updated); throw CheckFailure("Expected stale selection") }
    catch let error as APIError { try check(error.status == 400) }
    api.token = nil
    do { _ = try await api.deleteDraft(selected, from: memo); throw CheckFailure("Expected signed out") }
    catch let error as APIError { try check(error.status == 401) }
}
