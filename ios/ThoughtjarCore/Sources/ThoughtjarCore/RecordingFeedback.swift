public struct RecordingFeedback: Sendable {
    public static let limitSeconds = 900
    public private(set) var level = 0.0
    public private(set) var isQuiet = false
    public private(set) var finalSeconds: Int?
    private var quietSince: Double?
    private var previousTime: Double?
    private var recentLevels = Array(repeating: 0.0, count: 5)

    public init() {}

    /// Nil draws the weekly fireflies instead of a waveform.
    public static func jarBars(recording: Self?, hasMemos: Bool, reduceMotion: Bool) -> [Double]? {
        if recording == nil && hasMemos { return nil }
        guard let recording, !reduceMotion else { return [3, 6, 10, 15, 21, 15, 10, 6, 3] }

        // Match the web jar: newest level in the center, older samples rippling out.
        let peaks = [14.0, 20, 25, 29, 31, 29, 25, 20, 14]
        return peaks.enumerated().map { index, peak in
            peak * (0.12 + 0.88 * recording.recentLevels[abs(index - 4)])
        }
    }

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
            recentLevels = Array(repeating: 0, count: 5)
        }
        recentLevels.removeLast()
        recentLevels.insert(level, at: 0)
        previousTime = elapsed
        if averagePower.isFinite && averagePower < -60 {
            quietSince = quietSince ?? elapsed
        } else {
            quietSince = nil
        }
        isQuiet = quietSince.map { elapsed - $0 >= 5 } ?? false
    }
}
