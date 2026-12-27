enum AgeAccess: Equatable {
    case allowed
    case needsAdult
    case unavailable
    case declined

    enum SharingError: Error { case declined }

    // Until parental authorization is available, only a confirmed adult
    // bracket can unlock a session where Apple requires age sharing.
    @MainActor
    static func evaluate(
        requiresRange: () async throws -> Bool,
        requestLowerBound: () async throws -> Int?
    ) async -> AgeAccess {
        do {
            guard try await requiresRange() else { return .allowed }
            guard let minimum = try await requestLowerBound() else { return .needsAdult }
            return minimum >= 18 ? .allowed : .needsAdult
        } catch SharingError.declined {
            return .declined
        } catch {
            return .unavailable
        }
    }
}
