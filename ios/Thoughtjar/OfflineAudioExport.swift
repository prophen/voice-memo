#if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP
import Foundation
import ThoughtjarCore

/// The launch environment supplies the test tone so it never ships in the app bundle.
final class OfflineAudioExport: URLProtocol, @unchecked Sendable {
    static let enabled = ProcessInfo.processInfo.arguments.contains("-offlineAudioExport")
    static let listeningFixture = ProcessInfo.processInfo.arguments.contains("-uiTestListening")
    static let tone = ProcessInfo.processInfo.environment["THOUGHTJAR_EXPORT_WEBM"].flatMap { Data(base64Encoded: $0) }
    private static let origin = URL(string: "https://export.invalid")!
    private static let id = "00000000-0000-4000-8000-000000000087"
    private static let path = "/api/mobile/v1/memos/" + id
    private static let memoData = Data("""
        {"id":"\(id)","title":"Offline export tone","createdAt":"2026-12-19T12:00:00Z",
         "status":"ready","durationMs":1000,"canRetry":false,"audioContentType":"audio/webm"}
        """.utf8)
    static let memo = try! JSONDecoder().decode(Memo.self, from: memoData)
    private static let accountData = Data("""
        {"id":"offline-export","email":"fixture@example.invalid","verified":true}
        """.utf8)
    static let account = try! JSONDecoder().decode(Account.self, from: accountData)

    @MainActor static func makeClient() -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.protocolClasses = [OfflineAudioExport.self]
        return try! APIClient(baseURL: origin, token: "offline-export", session: URLSession(configuration: config))
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, request.httpMethod == "GET",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer offline-export" else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let body: Data
        let type: String
        if url.absoluteString == Self.origin.absoluteString + "/api/mobile/v1/session" {
            body = Self.accountData
            type = "application/json"
        } else if url.absoluteString == Self.origin.absoluteString + "/api/mobile/v1/memos" {
            body = Data(#"{"memos":["#.utf8) + Self.memoData + Data(#"],"hasMore":false}"#.utf8)
            type = "application/json"
        } else if url.absoluteString == Self.origin.absoluteString + "/api/mobile/v1/memos/timeline" {
            body = Data("[]".utf8)
            type = "application/json"
        } else if url.absoluteString == Self.origin.absoluteString + Self.path {
            body = Self.memoData
            type = "application/json"
        } else if url.absoluteString == Self.origin.absoluteString + Self.path + "/audio", let tone = Self.tone {
            body = tone
            type = "audio/webm"
        } else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                                       headerFields: ["Content-Type": type, "Content-Length": String(body.count)])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
}
#endif
