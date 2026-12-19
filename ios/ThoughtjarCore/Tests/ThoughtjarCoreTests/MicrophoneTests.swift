import ThoughtjarCore

@MainActor func microphoneChecks() async throws {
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
