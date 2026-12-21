import Foundation
import ThoughtjarCore

private final class GenerationProtocol: URLProtocol, @unchecked Sendable {
    private final class SavedIDs: @unchecked Sendable {
        private let lock = NSLock()
        private var ids: Set<String> = []
        func insert(_ id: String) -> Bool { lock.withLock { ids.insert(id).inserted } }
    }
    private static let saved = SavedIDs()
    static let delayed = AsyncStream<Void>.makeStream()

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url,
              url.path == "/api/mobile/v1/memos/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa/drafts",
              url.query == nil, request.httpMethod == "POST", !request.httpShouldHandleCookies,
              request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic",
              request.value(forHTTPHeaderField: "Content-Type") == "application/json",
              let body = payload(), body.count == 2, let kind = body["kind"],
              ["todo", "x_post", "blog_outline"].contains(kind), let id = body["requestId"],
              UUID(uuidString: id)?.uuidString.lowercased() == id else {
            client?.urlProtocol(self, didFailWithError: CheckFailure("Unexpected generation request"))
            return
        }
        if url.host == "lost.invalid", Self.saved.insert(id) {
            client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
            return
        }
        if url.host == "delayed.invalid" {
            if case .terminated = Self.delayed.continuation.yield(()) {
                client?.urlProtocol(self, didFailWithError: CheckFailure("Duplicate POST"))
            }
            Self.delayed.continuation.finish()
            return
        }
        let status = Int(url.host?.components(separatedBy: ".").first ?? "") ?? 200
        let action = ["id": url.host == "wrong.invalid" ? "other" : id,
                      "kind": url.host == "kind.invalid" ? "x_post" : kind,
                      "content": url.host == "empty.invalid" ? " " : "Synthetic \(kind)",
                      "created_at": "2026-01-01T12:00:00Z"]
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: try! JSONEncoder().encode(action))
        client?.urlProtocolDidFinishLoading(self)
    }

    private func payload() -> [String: String]? {
        if let data = request.httpBody { return try? JSONDecoder().decode([String: String].self, from: data) }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        return try? JSONSerialization.jsonObject(with: stream) as? [String: String]
    }
}

@MainActor func draftGenerationChecks() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [GenerationProtocol.self]
    let session = URLSession(configuration: config)
    func client(_ host: String) throws -> APIClient {
        let client = try APIClient(baseURL: URL(string: "https://\(host).invalid")!, token: "synthetic", session: session)
        client.processingAllowed = true
        return client
    }
    let source = #"""
    {"id":"AAAAAAAA-AAAA-4AAA-AAAA-AAAAAAAAAAAA","createdAt":"today","status":"ready","durationMs":1000,
     "canRetry":false,"transcript":"Synthetic note","actions":[{"id":"old","kind":"todo","content":"Keep"}]}
    """#
    func decode(_ text: String) throws -> Memo { try JSONDecoder().decode(Memo.self, from: Data(text.utf8)) }
    let memo = try decode(source)
    let id = try require(UUID(uuidString: memo.id))
    try check(memo.canGenerateDraft)
    try check(!decode(source.replacingOccurrences(of: "ready", with: "processing")).canGenerateDraft)
    try check(!decode(source.replacingOccurrences(of: "Synthetic note", with: " ")).canGenerateDraft)

    let delayedSession = URLSession(configuration: config)
    let delayed = try APIClient(baseURL: URL(string: "https://delayed.invalid")!,
                                token: "synthetic", session: delayedSession)
    delayed.processingAllowed = true
    let inFlight = Task {
        defer { GenerationProtocol.delayed.continuation.finish() }
        return try await delayed.generateDraft(.todo, from: memo)
    }
    var requests = GenerationProtocol.delayed.stream.makeAsyncIterator()
    guard await requests.next() != nil else { throw CheckFailure("Expected delayed POST") }
    do { _ = try await delayed.generateDraft(.todo, from: memo); throw CheckFailure("Expected busy") }
    catch is CancellationError {}
    delayed.token = "another-session"
    delayedSession.invalidateAndCancel()
    do { _ = try await inFlight.value; throw CheckFailure("Expected stale failure to be discarded") }
    catch is CancellationError {}
    try check(delayed.draftGeneration.attempt(for: id, kind: .todo) == nil)

    let api = try client("lost")
    for kind in DraftKind.allCases {
        do { _ = try await api.generateDraft(kind, from: memo); throw CheckFailure("Expected lost response") }
        catch let error as URLError { try check(error.code == .timedOut) }
        let failed = try require(api.draftGeneration.attempt(for: id, kind: kind))
        try check(failed.failure != nil && api.draftGeneration.attempt(for: UUID(), kind: kind) == nil)
        let updated = try await api.generateDraft(kind, from: memo)
        try check(updated.transcript == memo.transcript && updated.savedDrafts.count == 2)
        try check(updated.savedDrafts.first?.id == failed.id && updated.savedDrafts.last?.content == "Keep")
        try check(updated.savedDrafts.first?.content == "Synthetic \(kind.rawValue)")
        try check(api.draftGeneration.attempt(for: id, kind: kind) == nil)
    }
    let next = try client("success")
    let first = try await next.generateDraft(.todo, from: memo)
    let second = try await next.generateDraft(.todo, from: first)
    try check(second.savedDrafts.count == 3 && second.savedDrafts.first?.id != first.savedDrafts.first?.id)

    for status in [401, 402, 412, 429, 502] {
        let rejected = try client(String(status))
        do { _ = try await rejected.generateDraft(.todo, from: memo); throw CheckFailure("Expected rejection") }
        catch let error as APIError { try check(error.status == status) }
        if status == 402 {
            let attempt = try require(rejected.draftGeneration.attempt(for: id, kind: .todo))
            try check(attempt.failure?.contains("Thoughtjar Plus") == true)
        }
    }
    for host in ["wrong", "kind", "empty"] {
        do { _ = try await client(host).generateDraft(.todo, from: memo); throw CheckFailure("Expected invalid action") }
        catch let error as URLError { try check(error.code == .badServerResponse) }
    }

    do { _ = try await api.generateDraft(.todo, from: memo); throw CheckFailure("Expected new request") }
    catch let error as URLError { try check(error.code == .timedOut) }
    let pending = try require(api.draftGeneration.attempt(for: id, kind: .todo))
    let refreshed = try decode(source.replacingOccurrences(of: "old", with: pending.id))
    try check(api.draftGeneration.reconcile(refreshed) == pending.id)
    try check(api.draftGeneration.reconcile(refreshed) == nil)
    do { _ = try await api.generateDraft(.todo, from: memo); throw CheckFailure("Expected new request") }
    catch let error as URLError { try check(error.code == .timedOut) }
    api.token = nil
    try check(api.draftGeneration.attempt(for: id, kind: .todo) == nil)
    do { _ = try await api.generateDraft(.todo, from: memo); throw CheckFailure("Expected sign-in") }
    catch let error as APIError { try check(error.status == 401) }
}
