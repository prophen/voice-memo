import Foundation
import Observation

public enum PipVoice: String, CaseIterable, Sendable {
    case marin, cedar
}

public struct RewindDay: Encodable, Equatable, Sendable {
    public let start: String
    public let end: String
    public let timezone: String

    public init(now: Date = Date(), zone: TimeZone = .current) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let today = calendar.startOfDay(for: now)
        let yesterday = calendar.startOfDay(for: today.addingTimeInterval(-1))
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        start = yesterday.formatted(format)
        end = today.formatted(format)
        timezone = zone.identifier
    }
}

public struct PipAnswer: Decodable, Sendable {
    public struct Source: Decodable, Identifiable, Sendable {
        public let id: String
        public let title: String
        public let quote: String
        public let createdAt: String
    }
    public let answer: String
    public let sources: [Source]
}

public struct PipRequest: Encodable, Sendable {
    public struct Turn: Encodable, Sendable {
        public let question: String
        public let answer: String
        public let sourceIds: [String]
    }
    public let question: String
    public let timezone: String
    public let history: [Turn]
}

@MainActor @Observable public final class PipConversation {
    public struct Exchange: Identifiable {
        public let id = UUID()
        public let question: String
        public let response: PipAnswer
    }

    public private(set) var rewind: Exchange?
    public private(set) var rewindFailure: String?
    private var rewindDay: RewindDay?
    private var pendingRewind: UUID?
    public var isRewinding: Bool { pendingRewind != nil }

    public var draft = ""
    public private(set) var exchanges: [Exchange] = []
    public private(set) var failure: String?
    private var pending: UUID?
    public var isAsking: Bool { pending != nil }
    private var question: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    public var tooLong: Bool { question.utf16.count > 2000 }
    public var canSend: Bool { !isAsking && !question.isEmpty && !tooLong }

    public init() {}

    public func updateDay(_ day: RewindDay = RewindDay()) {
        guard rewindDay != day else { return }
        clearRewind()
        rewindDay = day
    }

    public func refreshRewind(day: RewindDay = RewindDay(),
                              using send: @MainActor (RewindDay) async throws -> PipAnswer) async throws {
        updateDay(day)
        guard !isRewinding else { return }
        let id = UUID()
        pendingRewind = id
        rewindFailure = nil
        defer { if pendingRewind == id { pendingRewind = nil } }
        do {
            let response = try await send(day)
            guard pendingRewind == id, !Task.isCancelled else { return }
            rewind = Exchange(question: "Yesterday", response: response)
        } catch {
            guard pendingRewind == id, !Task.isCancelled else { return }
            rewindFailure = error.localizedDescription
            throw error
        }
    }

    public func reset() {
        clearRewind()
        clearChat()
    }

    private func clearRewind() {
        rewindDay = nil
        pendingRewind = nil
        rewind = nil
        rewindFailure = nil
    }

    private func clearChat() {
        pending = nil
        exchanges = []
        draft = ""
        failure = nil
    }

    public func sourceDeleted(_ id: String) {
        if rewind?.response.sources.contains(where: { $0.id == id }) == true { clearRewind() }
        if exchanges.contains(where: { $0.response.sources.contains { $0.id == id } }) { clearChat() }
    }

    public func reconcileLibrary(previous: Set<String>, current: Set<String>,
                                 existsOutsidePage: @MainActor (String) async throws -> Bool = { _ in false }) async throws {
        let cited = Set(exchanges.flatMap { $0.response.sources.map(\.id) } + (rewind?.response.sources.map(\.id) ?? []))
        let rewindAtRefresh = pendingRewind
        let pendingAtRefresh = pending
        let relevant = isAsking || isRewinding ? cited.union(previous) : cited
        for id in relevant.subtracting(current) {
            guard try await !existsOutsidePage(id) else { continue }
            sourceDeleted(id)
            if pending == pendingAtRefresh { pending = nil }
            if pendingRewind == rewindAtRefresh { pendingRewind = nil }
        }
    }

    public func ask(using send: @MainActor (PipRequest) async throws -> PipAnswer) async throws {
        guard canSend else { return }
        let id = UUID()
        pending = id
        failure = nil
        let history = exchanges.suffix(6).filter { !$0.response.sources.isEmpty }.map {
            PipRequest.Turn(question: $0.question, answer: $0.response.answer,
                            sourceIds: $0.response.sources.map(\.id))
        }
        let request = PipRequest(question: question, timezone: TimeZone.current.identifier, history: history)
        defer { if pending == id { pending = nil } }
        do {
            let response = try await send(request)
            guard pending == id, !Task.isCancelled else { return }
            // Match the web sheet's 24 messages (12 question/answer pairs).
            if exchanges.count == 12 { exchanges.removeFirst() }
            exchanges.append(Exchange(question: request.question, response: response))
            draft = ""
        } catch {
            guard pending == id, !Task.isCancelled else { return }
            failure = error.localizedDescription
            throw error
        }
    }
}
