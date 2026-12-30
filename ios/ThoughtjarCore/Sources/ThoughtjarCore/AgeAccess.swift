public enum AgeAccess: Equatable {
    case notRequired, adult, under13, teen13To15, teen16To17
    case unavailable, declined, unsupported, accountRestricted

    public var cloudEligible: Bool { self == .notRequired || self == .adult }
    public var minorBand: MinorAgeBand? {
        switch self {
        case .under13: .under13
        case .teen13To15: .teen13To15
        case .teen16To17: .teen16To17
        default: nil
        }
    }
    public var permitsPrivateRecording: Bool { self != .under13 && !cloudEligible }
    public enum SharingError: Error { case declined }

    @MainActor
    public static func evaluate(
        requiresRange: () async throws -> Bool,
        requestLowerBound: () async throws -> Int?
    ) async -> AgeAccess {
        do {
            guard try await requiresRange() else { return .notRequired }
            let minimum = try await requestLowerBound() ?? 0
            switch minimum {
            case ..<13: return .under13
            case 13..<16: return .teen13To15
            case 16..<18: return .teen16To17
            default: return .adult
            }
        } catch SharingError.declined {
            return .declined
        } catch {
            return .unavailable
        }
    }
}
