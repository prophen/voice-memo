import Foundation
import Observation

public enum DraftKind: String, CaseIterable, Sendable {
    case todo
    case xPost = "x_post"
    case blogOutline = "blog_outline"

    public var title: String {
        switch self {
        case .todo: "To-do list"
        case .xPost: "X post draft"
        case .blogOutline: "Blog outline"
        }
    }
}

extension Memo {
    public var canGenerateDraft: Bool {
        status == "ready" && UUID(uuidString: id) != nil &&
            transcript?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }
}

@MainActor @Observable public final class DraftGeneration {
    public struct Attempt {
        public let id: String
        public let failure: String?
    }

    private struct Key: Hashable {
        let memoID: UUID
        let kind: DraftKind
    }

    private var attempts: [Key: Attempt] = [:]

    public func attempt(for memoID: UUID, kind: DraftKind) -> Attempt? {
        attempts[Key(memoID: memoID, kind: kind)]
    }

    func reset() { attempts.removeAll() }

    func begin(_ memoID: UUID, kind: DraftKind) throws -> String {
        let key = Key(memoID: memoID, kind: kind)
        let previous = attempts[key]
        if let previous, previous.failure == nil { throw CancellationError() }
        let id = previous?.id ?? UUID().uuidString.lowercased()
        attempts[key] = Attempt(id: id, failure: nil)
        return id
    }

    func finish(_ memoID: UUID, kind: DraftKind, id: String, error: Error? = nil) {
        let key = Key(memoID: memoID, kind: kind)
        guard attempts[key]?.id == id else { return }
        guard let error else {
            attempts[key] = nil
            return
        }
        let message = switch (error as? APIError)?.status {
        case 402: "New drafts require Thoughtjar Plus. Open Account → Plan and usage to upgrade."
        case 412: "Wait for processing to finish, then refresh this memo."
        case 429: "Daily limit reached. Try again tomorrow."
        case 502: "Generation failed. This attempt counts toward your daily limit."
        default: "Couldn’t confirm the draft was saved. Retry to check for it first."
        }
        attempts[key] = Attempt(id: id, failure: message)
    }

    // A refresh may find a saved action after its POST response was lost.
    public func reconcile(_ memo: Memo) -> String? {
        guard let id = UUID(uuidString: memo.id) else { return nil }
        var selected: String?
        for action in memo.actions ?? [] {
            guard let kind = action.kind.flatMap(DraftKind.init(rawValue:)),
                  let attempt = attempt(for: id, kind: kind), attempt.failure != nil,
                  attempt.id == action.id, SavedDraft(action) != nil else { continue }
            finish(id, kind: kind, id: action.id)
            selected = selected ?? action.id
        }
        return selected
    }
}
