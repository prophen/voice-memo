import Foundation

public struct MemoPreview: Sendable {
    public let title: String
    public let summary: String
    public let quote: String?
    public let transcript: String

    public init(_ memo: Memo) throws {
        guard memo.status == "ready", let title = memo.title,
              let summary = memo.summary, let transcript = memo.transcript else {
            throw APIError(status: 412, message: "The full memo isn’t ready to preview.")
        }
        self.title = title
        self.summary = summary
        quote = memo.pullQuote
        self.transcript = transcript
    }
}

extension APIClient {
    public func publicLink(token: String?) throws -> URL? {
        guard let token else { return nil }
        guard let uuid = UUID(uuidString: token), uuid.uuidString.lowercased() == token else {
            throw URLError(.badServerResponse)
        }
        return baseURL.appending(path: "share/" + token)
    }
}
