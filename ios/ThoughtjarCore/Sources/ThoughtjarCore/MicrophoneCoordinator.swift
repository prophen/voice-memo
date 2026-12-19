@MainActor public final class MicrophoneCoordinator {
    public static let shared = MicrophoneCoordinator()

    public enum Owner { case memo, pipCall }

    public final class Lease {
        fileprivate init() {}
    }

    private var active: (owner: Owner, lease: Lease?)?
    public var pipCallActive: Bool { active?.owner == .pipCall }
    private init() {}

    /// Reserve before awaiting permission. A throwing start must unwind any partial hardware setup.
    public func start(_ owner: Owner, perform: @MainActor () async throws -> Void) async throws -> Lease {
        if let active {
            let message = active.owner == .memo
                ? "Finish recording your memo before using the microphone."
                : "End the Pip call before using the microphone."
            throw APIError(status: 0, message: message)
        }
        let lease = Lease()
        active = (owner, lease)
        do {
            try await perform()
            return lease
        } catch {
            active = nil
            throw error
        }
    }

    /// A late callback must not deactivate a newer session, even for the same owner.
    public func release(_ lease: Lease, deactivate: () -> Void) {
        guard active?.lease === lease else { return }
        active?.lease = nil
        deactivate()
        active = nil
    }
}
