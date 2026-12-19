import ThoughtjarCore

private func recordingJarChecks() throws {
    func bars(_ recording: RecordingFeedback?, hasMemos: Bool = true, reduced: Bool = false) -> [Double]? {
        RecordingFeedback.jarBars(recording: recording, hasMemos: hasMemos, reduceMotion: reduced)
    }

    let rest = [3.0, 6, 10, 15, 21, 15, 10, 6, 3]
    var feedback = RecordingFeedback()
    let silent = try require(bars(feedback))
    try check(silent.count == 9 && silent.allSatisfy { $0 > 0 })
    feedback.sample(averagePower: -160, elapsed: 0)
    try check(bars(feedback) == silent)
    feedback.sample(averagePower: -30, elapsed: 0.1)
    let speech = try require(bars(feedback))
    try check(speech[4] > silent[4] && speech[4] < 31 && speech[3] == silent[3])
    try check(bars(feedback, hasMemos: false) == speech)
    try check(bars(feedback, reduced: true) == rest)
    feedback.sample(averagePower: 3, elapsed: 0.2)
    let loud = try require(bars(feedback))
    try check(loud[4] == 31 && loud[3] == loud[5] && loud[3] > speech[3])
    try check(bars(feedback, reduced: true) == rest)
    for tick in 3...6 { feedback.sample(averagePower: 0, elapsed: Double(tick) / 10) }
    try check(bars(feedback) == [14, 20, 25, 29, 31, 29, 25, 20, 14])
    feedback.sample(averagePower: .nan, elapsed: 0.7)
    try check(try require(bars(feedback))[4] == silent[4])
    feedback.sample(averagePower: -.infinity, elapsed: 3)
    try check(bars(feedback) == silent)

    // Finalizing and idle both pass nil; the next recording starts fresh.
    try check(bars(nil) == nil && bars(nil, reduced: true) == nil)
    try check(bars(nil, hasMemos: false) == rest)
    try check(bars(RecordingFeedback()) == silent)
}

private func recordingFeedbackChecks() throws {
    try recordingJarChecks()
    var feedback = RecordingFeedback()
    try check(feedback.level == 0 && !feedback.isQuiet && feedback.finalSeconds == nil)
    feedback.sample(averagePower: 3, elapsed: 0)
    try check(feedback.level == 1)
    feedback.sample(averagePower: -30, elapsed: 1)
    try check(feedback.level == 0.5)
    for second in 2...6 {
        feedback.sample(averagePower: -160, elapsed: Double(second))
        try check(feedback.level == 0 && !feedback.isQuiet)
    }
    feedback.sample(averagePower: -60, elapsed: 7)
    try check(!feedback.isQuiet)
    feedback.sample(averagePower: -90, elapsed: 8)
    feedback.sample(averagePower: -90, elapsed: 839.9)
    try check(!feedback.isQuiet && feedback.finalSeconds == nil)
    feedback.sample(averagePower: .nan, elapsed: 840)
    try check(feedback.level == 0 && feedback.finalSeconds == 60)
    for second in 841...846 {
        feedback.sample(averagePower: -75, elapsed: Double(second))
        try check(feedback.isQuiet == (second == 846))
    }
    try check(feedback.finalSeconds == 54)
    feedback.sample(averagePower: -20, elapsed: 846.1)
    try check(!feedback.isQuiet && feedback.finalSeconds == 54)
    feedback.sample(averagePower: -20, elapsed: 899.99)
    try check(feedback.finalSeconds == 1)
    feedback.sample(averagePower: -20, elapsed: 900)
    try check(feedback.finalSeconds == nil)
}

@MainActor func microphoneChecks() async throws {
    try recordingFeedbackChecks()
    let microphone = MicrophoneCoordinator.shared
    var starts = 0
    var stops = 0

    func expectBusy(_ owner: MicrophoneCoordinator.Owner) async throws {
        let before = starts
        do {
            _ = try await microphone.start(owner) { starts += 1 }
            try check(false)
        } catch is APIError {
            try check(starts == before)
        }
    }

    enum StartFailure: Error { case denied }
    for first in [MicrophoneCoordinator.Owner.memo, .pipCall] {
        let second: MicrophoneCoordinator.Owner = first == .memo ? .pipCall : .memo
        do {
            _ = try await microphone.start(first) {
                await Task.yield()
                try await expectBusy(second)
                throw StartFailure.denied
            }
            try check(false)
        } catch StartFailure.denied {}

        let old = try await microphone.start(second) { starts += 1 }
        try await expectBusy(first)
        microphone.release(old) { stops += 1 }

        let current = try await microphone.start(first) { starts += 1 }
        microphone.release(old) { stops += 1 }
        try await expectBusy(second)
        try await expectBusy(first)
        microphone.release(current) { stops += 1 }

        let next = try await microphone.start(first) { starts += 1 }
        microphone.release(current) { stops += 1 }
        try await expectBusy(second)
        microphone.release(next) { stops += 1 }
        microphone.release(next) { stops += 1 }
        try check(starts == stops)
    }
    try check(starts == 6)
}
