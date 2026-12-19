import Foundation

/// Only the current load may hand a player to the audio session.
@MainActor public final class PlaybackLoad {
    private var task: Task<Void, Never>?
    private var generation = UUID()
    public private(set) var blocked = false

    public init() {}

    public func cancel() {
        generation = UUID()
        task?.cancel()
        task = nil
    }

    public func beginRecording() {
        blocked = true
        cancel()
    }

    public func finishRecordingStartup() { blocked = false }

    @discardableResult
    public func start<Value>(
        prepare: @escaping @MainActor () async throws -> Value,
        play: @escaping @MainActor (Value) throws -> Void,
        onFailure: @escaping @MainActor (Error) -> Void
    ) -> Task<Void, Never>? {
        guard !blocked else { return nil }
        cancel()
        let request = generation
        let load = Task {
            guard request == generation, !Task.isCancelled else { return }
            do {
                let value = try await prepare()
                guard request == generation, !blocked, !Task.isCancelled else { return }
                try play(value)
            } catch {
                guard request == generation, !Task.isCancelled else { return }
                onFailure(error)
            }
        }
        task = load
        return load
    }
}
