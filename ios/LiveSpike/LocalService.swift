#if DEBUG && LOCAL_PIP
import Foundation

struct LocalMemo: Identifiable {
    let id, title, time, place: String
    var transcript: String { "\(title) starts \(time) at \(place)." }

    static let library = [
        LocalMemo(id: "pottery", title: "Pottery class", time: "Saturday at ten", place: "Maple Studio"),
        LocalMemo(id: "choir", title: "Choir rehearsal", time: "Tuesday at six", place: "Cedar Hall")
    ]
}

// Intercept every request on the sample app's private session, including unexpected paths.
final class LocalService: URLProtocol, @unchecked Sendable {
    enum Fault { case stall, expired, forbiddenLookup, manualStart }
    @MainActor static var fault: Fault?
    @MainActor static private(set) var stalled = false
    @MainActor static weak var app: AppModel?
    @MainActor static weak var peers: LocalPeers?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    private var work: Task<Void, Never>?

    override func startLoading() {
        work = Task { @MainActor in
            do {
                try Task.checkCancellation()
                let (status, data) = try await responseData()
                try Task.checkCancellation()
                let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
                client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                client?.urlProtocol(self, didLoad: data)
                client?.urlProtocolDidFinishLoading(self)
            } catch {
                if !Task.isCancelled { client?.urlProtocol(self, didFailWithError: error) }
            }
        }
    }

    override func stopLoading() { work?.cancel() }

    private func body() throws -> Data {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { throw URLError(.badURL) }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count >= 0 else { throw URLError(.cannotDecodeContentData) }
            if count == 0 { return data }
            data.append(contentsOf: buffer.prefix(count))
        }
    }

    @MainActor private func responseData() async throws -> (Int, Data) {
        guard request.url?.host == "local.invalid" else { throw URLError(.badURL) }
        guard let user = Self.app?.account, let token = Self.app?.api?.token,
              request.value(forHTTPHeaderField: "Authorization") == "Bearer \(token)" else {
            return (401, Data())
        }
        if request.httpMethod == "GET" {
            switch request.url?.path {
            case "/api/mobile/v1/session":
                if Self.fault == .expired { return (401, Data()) }
                return (200, try JSONEncoder().encode(user))
            case "/api/mobile/v1/memos":
                return (200, Data(#"{"memos":[],"hasMore":false}"#.utf8))
            default: throw URLError(.badURL)
            }
        }
        guard request.httpMethod == "POST" else { throw URLError(.badURL) }
        if request.url?.path == "/api/mobile/v1/logout" { return (200, Data(#"{"ok":true}"#.utf8)) }
        guard let peers = Self.peers else { throw URLError(.cancelled) }
        switch request.url?.path {
        case "/api/mobile/v1/live":
            if Self.fault == .stall {
                Self.stalled = true
                defer { Self.stalled = false }
                try await Task.sleep(for: .seconds(60))
            }
            if Self.fault == .expired { return (401, Data()) }
            let offer = try JSONDecoder().decode([String: String].self, from: body())
            guard let sdp = offer["sdp"], let voice = offer["voice"], ["marin", "cedar"].contains(voice)
            else { throw URLError(.badURL) }
            let answer = try await peers.answer(sdp)
            return (201, try JSONSerialization.data(withJSONObject: [
                "session": ["id": peers.id], "transport": ["sdp": answer]
            ]))
        case "/api/mobile/v1/memos/ask":
            struct Query: Decodable {
                struct Turn: Decodable { let sourceIds: [String] }
                let question: String
                let history: [Turn]
            }
            let query = try JSONDecoder().decode(Query.self, from: body())
            let question = query.question.lowercased()
            let followUp = question.contains("where")
            let memo = LocalMemo.library.first {
                followUp ? query.history.last?.sourceIds.contains($0.id) == true : question.contains($0.id)
            }
            try await Task.sleep(for: .milliseconds(900))
            if Self.fault == .forbiddenLookup { return (403, Data()) }
            guard let memo else { return (404, Data()) }
            let source = ["id": memo.id, "title": memo.title, "quote": memo.transcript,
                          "createdAt": "2026-01-01T00:00:00Z"]
            return (200, try JSONSerialization.data(withJSONObject: [
                "answer": followUp ? "At \(memo.place)." : "It starts \(memo.time).",
                "sources": [source]
            ] as [String: Any]))
        default:
            throw URLError(.badURL)
        }
    }
}
#endif
