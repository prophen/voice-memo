import Foundation
import Observation

/// Session-only feedback for the serial queue. The store remains the source of truth.
@MainActor @Observable public final class RecordingProgress {
    private var active: UUID?
    private var failed = Set<UUID>()

    public init() {}

    public func track(_ id: UUID, operation: @MainActor () async throws -> Void) async rethrows {
        active = id
        failed.remove(id)
        defer { active = nil }
        do { try await operation() }
        catch {
            #if DEBUG
            if error is DebugSyncPause { throw error }
            #endif
            failed.insert(id)
            throw error
        }
    }

    private enum State { case capture, waiting, syncing, attention, retained }

    private func state(_ item: LocalRecording) -> State {
        switch item.phase {
        case .synced: return .retained
        case .recording: return .capture
        case .discarding: return active == item.id ? .syncing : .attention
        case .pending, .uploaded:
            if active == item.id { return .syncing }
            return failed.contains(item.id) ? .attention : .waiting
        }
    }

    public func status(_ item: LocalRecording) -> String {
        switch state(item) {
        case .capture: return "Recording not finalized · Pull to refresh after recording to recover"
        case .retained: return "Synced · local copy retained"
        case .syncing: return item.phase == .discarding ? "Finishing discard…" : "Saved on iPhone · Syncing…"
        case .waiting:
            return item.phase == .uploaded ? "Audio uploaded · waiting for processing" : "Saved on iPhone · waiting to upload"
        case .attention:
            if item.phase == .discarding { return "Discard pending · Retry sync to finish" }
            let stage = item.phase == .uploaded ? "Audio uploaded" : "Saved on iPhone"
            return "\(stage) · Sync failed. Try Sync saved recordings again or export the audio."
        }
    }

    public func summary(_ items: [LocalRecording]) -> String {
        let counts = items.reduce(into: [State: Int]()) { $0[state($1), default: 0] += 1 }
        return [
            counts[.attention].map { "Needs attention: \($0)" },
            counts[.syncing].map { "Syncing: \($0)" },
            counts[.waiting].map { "Waiting: \($0)" }
        ].compactMap { $0 }.joined(separator: " · ")
    }
}
