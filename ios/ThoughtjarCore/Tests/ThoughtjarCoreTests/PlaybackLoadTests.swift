import Foundation
import ThoughtjarCore

private final class StalledAudio: URLProtocol, @unchecked Sendable {
    @MainActor static var sentPrefix = false
    @MainActor static var stopped = false

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                                       headerFields: ["Content-Length": "65536"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(repeating: 1, count: 16384))
        Task { @MainActor in StalledAudio.sentPrefix = true }
        // Leave the remaining body outstanding until URLSession cancels it.
    }
    override func stopLoading() {
        Task { @MainActor in StalledAudio.stopped = true }
    }
}

@MainActor func playbackTakeoverChecks() async throws {
    func waitFor(_ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while !condition() {
            guard ContinuousClock.now < deadline else { throw CheckFailure("Playback takeover timed out") }
            try await Task.sleep(for: .milliseconds(10))
        }
    }
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StalledAudio.self]
    let session = URLSession(configuration: config)
    defer { session.invalidateAndCancel() }
    let api = try APIClient(baseURL: URL(string: "https://memo.invalid")!, token: "synthetic", session: session)
    let load = PlaybackLoad()
    var starts = 0
    var failures = 0
    var cancelled = false
    let download = try require(load.start {
        do { return try await api.audio(id: UUID()) }
        catch {
            cancelled = error is CancellationError || (error as? URLError)?.code == .cancelled
            throw error
        }
    } play: { _ in starts += 1 } onFailure: { _ in failures += 1 })
    try await waitFor { StalledAudio.sentPrefix }
    try check(!StalledAudio.stopped && starts == 0 && failures == 0)
    load.beginRecording()
    try check(load.blocked && download.isCancelled)
    try await waitFor { StalledAudio.stopped && cancelled }
    await download.value
    try check(starts == 0 && failures == 0)
    load.finishRecordingStartup()
    print("Passed partial memo download: stopLoading and cancellation observed, no playback or error.")

    // A decoder may finish successfully despite cancellation, even after startup unblocks.
    var completion: CheckedContinuation<Data, Never>?
    let late = try require(load.start {
        await withCheckedContinuation { completion = $0 }
    } play: { _ in starts += 1 } onFailure: { _ in failures += 1 })
    try await waitFor { completion != nil }
    load.beginRecording()
    load.finishRecordingStartup()
    completion?.resume(returning: Data([1]))
    await late.value
    try check(starts == 0 && failures == 0)
    let replay = try require(load.start { Data([2]) } play: { _ in starts += 1 } onFailure: { _ in failures += 1 })
    await replay.value
    try check(starts == 1 && failures == 0)
    print("Passed late success: only explicit replay started playback.")
}
