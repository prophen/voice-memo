import Foundation

public struct Account: Codable, Equatable, Sendable {
    public let id: String
    public let email: String
    public let verified: Bool
    public let cloudRestricted: Bool?
}
public enum MinorAgeBand: String, Codable, Sendable {
    case under13 = "under13"
    case teen13To15 = "13-15"
    case teen16To17 = "16-17"
}
public struct Session: Codable, Sendable {
    public let token: String
    public let user: Account
}
public struct Memo: Codable, Identifiable, Sendable {
    public let id: String
    public let createdAt: String
    public let status: String
    public let title: String?
    public let summary: String?
    public let transcript: String?
    public let error: String?
    public let durationMs: Int
    public let canRetry: Bool
    public let tags: [String]?
    public let mood: String?
    public let energy: String?
    public let pullQuote: String?
    public let audioContentType: String?
    public let shareToken: String?
    public internal(set) var actions: [MemoAction]?
    public var savedDrafts: [SavedDraft] { (actions ?? []).compactMap(SavedDraft.init) }
    public var isUnfinished: Bool { status == "uploading" || status == "processing" || status == "error" }
    public var canDiscard: Bool { (status == "uploading" || status == "error") && transcript == nil }
    public var quoteRange: Range<String.Index>? {
        guard let transcript, let pullQuote, !pullQuote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let words = pullQuote.split(whereSeparator: { $0.isWhitespace }).map { NSRegularExpression.escapedPattern(for: String($0)) }
        return transcript.range(of: words.joined(separator: "\\s+"), options: .regularExpression)
    }
}
public struct MemoAction: Codable, Identifiable, Sendable {
    public let id: String
    public let kind: String?
    public let content: String?
    public let created_at: String?
}
public struct SavedDraft: Identifiable, Hashable, Sendable {
    public let id: String
    public let title: String
    public let content: String
    public let createdAt: String?

    init?(_ action: MemoAction) {
        guard let content = action.content, !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        id = action.id
        self.content = content
        createdAt = action.created_at
        title = action.kind.flatMap(DraftKind.init(rawValue:))?.title ?? "Draft"
    }
}

extension Array where Element == SavedDraft {
    public func selectedDraft(id: String?) -> SavedDraft? {
        first { $0.id == id } ?? first
    }
}

public struct MemoPage: Codable, Sendable {
    public var memos: [Memo]
    public let hasMore: Bool
}

public enum MemoLibraryState: Sendable {
    case loading, unavailable, empty, populated

    public init(page: MemoPage?, refreshFailed: Bool) {
        guard let page else {
            self = refreshFailed ? .unavailable : .loading
            return
        }
        self = page.memos.isEmpty ? .empty : .populated
    }
}
public struct Upload: Codable, Sendable {
    public let memoId: String
    public let url: URL
}
public struct APIError: Error, LocalizedError, Sendable {
    public let status: Int
    public let message: String
    public let retryAfter: Int?
    public var errorDescription: String? { message }
    public init(status: Int, message: String, retryAfter: Int? = nil) {
        self.status = status
        self.message = message
        self.retryAfter = retryAfter
    }
}
public struct LocalRecording: Codable, Identifiable, Equatable, Sendable {
    public enum Phase: String, Codable, Sendable { case recording, pending, uploaded, synced, discarding }
    public let id: UUID
    public let ownerID: String
    public let server: String
    public let createdAt: Date
    public var durationMs: Int
    public var phase: Phase
    public var canDiscard: Bool { phase == .pending || phase == .uploaded }
    public var importedFormat: RecordingFormat?
    public var format: RecordingFormat { importedFormat ?? .m4a }
    public init(ownerID: String, server: String) {
        id = UUID(); self.ownerID = ownerID; self.server = server
        createdAt = Date(); durationMs = 0; phase = .recording
    }
}
