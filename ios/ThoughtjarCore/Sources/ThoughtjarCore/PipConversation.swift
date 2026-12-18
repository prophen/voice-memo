import Foundation
import Observation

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

    public var draft = ""
    public private(set) var exchanges: [Exchange] = []
    public private(set) var failure: String?
    private var pending: UUID?
    public var isAsking: Bool { pending != nil }
    private var question: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    public var tooLong: Bool { question.utf16.count > 2000 }
    public var canSend: Bool { !isAsking && !question.isEmpty && !tooLong }

    public init() {}

    public func reset() {
        pending = nil
        exchanges = []
        draft = ""
        failure = nil
    }

    public func reconcileLibrary(previous: Set<String>, current: Set<String>,
                                 existsOutsidePage: @MainActor (String) async throws -> Bool = { _ in false }) async throws {
        let cited = Set(exchanges.flatMap { $0.response.sources.map(\.id) })
        let pendingAtRefresh = pending
        let relevant = isAsking ? cited.union(previous) : cited
        for id in relevant.subtracting(current) {
            guard try await !existsOutsidePage(id) else { continue }
            let stillCited = exchanges.contains { $0.response.sources.contains { $0.id == id } }
            if stillCited || (isAsking && pending == pendingAtRefresh) {
                reset()
                return
            }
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
