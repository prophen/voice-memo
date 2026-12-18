public enum RecordControl: Equatable {
    case ready, recording, saving, waiting(String)

    public init(recording: Bool, finalizing: Bool, busyReason: String?) {
        if recording { self = .recording }
        else if finalizing { self = .saving }
        else if let busyReason { self = .waiting(busyReason) }
        else { self = .ready }
    }

    public var enabled: Bool { self == .ready || self == .recording }

    public var label: String {
        switch self {
        case .ready: "Record"
        case .recording: "Stop and save"
        case .saving: "Saving…"
        case .waiting(let reason): reason
        }
    }
}
