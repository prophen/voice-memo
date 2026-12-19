public struct RecordingFeedback: Sendable {
    public static let limitSeconds = 900
    public private(set) var level = 0.0
    public private(set) var isQuiet = false
    public private(set) var finalSeconds: Int?
    private var quietSince: Double?
    private var previousTime: Double?

    public init() {}

    public mutating func sample(averagePower: Float, elapsed: Double) {
        guard elapsed.isFinite, elapsed >= 0 else {
            self = Self()
            return
        }
        let remaining = Double(Self.limitSeconds) - elapsed
        finalSeconds = remaining > 0 && remaining <= 60 ? Int(remaining.rounded(.up)) : nil

        // Map -60 dBFS (the web recorder's 0.001 RMS floor) through full scale.
        level = averagePower.isFinite ? min(1, max(0, 1 + Double(averagePower) / 60)) : 0
        if let previousTime, elapsed < previousTime || elapsed - previousTime > 1 {
            quietSince = nil // Don't count unobserved time as silence.
        }
        previousTime = elapsed
        if averagePower.isFinite && averagePower < -60 {
            quietSince = quietSince ?? elapsed
        } else {
            quietSince = nil
        }
        isQuiet = quietSince.map { elapsed - $0 >= 5 } ?? false
    }
}
