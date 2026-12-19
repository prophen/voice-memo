#if DEBUG
import Foundation

public struct DebugUploadBytes: Sendable, Equatable {
    public let sent: Int64
    public let expected: Int64

    public init(sent: Int64, expected: Int64) {
        self.sent = sent
        self.expected = expected
    }

    public var description: String {
        let total = expected > 0 ? String(expected) : "unknown total"
        return "URLSession: \(sent) of \(total) bytes sent"
    }
}

/// In-memory evidence for one armed upload. Ordinary retries must not erase it.
public struct DebugUploadDiagnostics {
    public enum Stage: String {
        case lookup = "Checking for an existing memo"
        case preparing = "Checking local audio"
        case signing = "Requesting upload URL"
        case uploading = "Uploading audio"
        case saving = "Saving upload status"
        case confirming = "Confirming upload"
    }

    public private(set) var stage: Stage?
    public private(set) var bytes: DebugUploadBytes?
    public private(set) var paused = false
    public private(set) var outcome: String?
    public private(set) var pauseBytes: DebugUploadBytes?

    public init() {}

    public mutating func enter(_ stage: Stage) {
        self.stage = stage
    }

    public mutating func report(_ value: DebugUploadBytes, didPause: Bool) {
        guard stage == .uploading, outcome == nil else { return }
        if value.sent >= (bytes?.sent ?? 0) { bytes = value }
        if didPause && pauseBytes == nil {
            pauseBytes = value
            paused = true
        }
    }

    public mutating func resume() { paused = false }

    public mutating func finish(error: Error?) {
        paused = false
        if let error {
            let reason: String
            if let api = error as? APIError {
                reason = api.status > 0 ? "HTTP \(api.status)" : "Incomplete upload"
            } else if let network = error as? URLError {
                reason = network.localizedDescription
            } else {
                reason = "Error \((error as NSError).code)"
            }
            let timing = pauseBytes != nil ? "after reaching the pause" : "before reaching the pause"
            outcome = "Failed \(timing): \(reason)\nInterruption not verified."
        } else {
            outcome = pauseBytes != nil ? "Sync attempt finished." : "No upload needed. Pause not reached."
        }
    }
}
#endif
