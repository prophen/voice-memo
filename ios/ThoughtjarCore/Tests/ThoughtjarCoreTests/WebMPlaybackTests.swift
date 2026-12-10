import AVFoundation
import Foundation
import ThoughtjarCore

func webMPlaybackChecks() async throws {
    let passthrough = Data("existing m4a bytes".utf8)
    try check(WebMPlayback.prepare(passthrough) == passthrough)
    func element(_ id: [UInt8], _ payload: Data) -> Data {
        precondition(payload.count < 127)
        return Data(id + [0x80 | UInt8(payload.count)]) + payload
    }
    func fixture(packet: [UInt8] = [0xf8, 0xff, 0xfe], channels: UInt8 = 1, lacing: UInt8 = 0, extra: Data = Data()) -> Data {
        let head = Data("OpusHead".utf8) + Data([1, channels, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0])
        let track = element([0xd7], Data([1])) + element([0x83], Data([2]))
            + element([0x86], Data("A_OPUS".utf8)) + element([0x63, 0xa2], head)
        let tracks = element([0x16, 0x54, 0xae, 0x6b], element([0xae], track))
        let cluster = Data([0x1f, 0x43, 0xb6, 0x75, 0xff])
            + element([0xa3], Data([0x81, 0, 0, lacing] + packet))
        return Data([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0xff]) + tracks + cluster + extra
    }
    func rejects(_ data: Data) throws {
        do { _ = try WebMPlayback.prepare(data); throw CheckFailure("Expected invalid/unsupported WebM rejection") }
        catch is WebMPlayback.Failure { }
    }
    let original = fixture()
    let wrapped = try WebMPlayback.prepare(original)
    try check(wrapped.starts(with: Data("caff".utf8)))
    try check(wrapped.suffix(3) == Data([0xf8, 0xff, 0xfe]))
    // Unknown Segment/Cluster sizes and consecutive clusters are emitted by browsers.
    let second = Data([0x1f, 0x43, 0xb6, 0x75, 0xff]) + element([0xa3], Data([0x81, 0, 20, 0, 0xf8, 0xff, 0xfe]))
    let two = try WebMPlayback.prepare(fixture(extra: second))
    try check(two.suffix(6) == Data([0xf8, 0xff, 0xfe, 0xf8, 0xff, 0xfe]))
    try rejects(fixture(channels: 3))
    try rejects(fixture(lacing: 2))
    try rejects(fixture(packet: [0xfb])) // Missing code-3 count.
    try rejects(fixture(packet: [0xfb, 0]))
    try rejects(fixture(packet: [0xfb, 63])) // More than 120 ms.
    let variable = Data([0x1f, 0x43, 0xb6, 0x75, 0xff]) + element([0xa3], Data([0x81, 0, 20, 0, 0xf0, 0xff, 0xfe]))
    try rejects(fixture(extra: variable))
    try rejects(original + Data([0xa3, 0xfe])) // Declared block runs past input.
    try rejects(Data([0x1a, 0x45, 0xdf, 0xa3, 0]))
    try rejects(Data([0x1a, 0x45, 0xdf, 0xa3]) + Data(repeating: 0, count: 15 * 1024 * 1024))
    for end in 4..<original.count { try rejects(Data(original.prefix(end))) }
    // Cancellation also applies to the CPU conversion, not just the preceding download.
    let cancelled = Task.detached {
        while !Task.isCancelled { await Task.yield() }
        return try WebMPlayback.prepare(original)
    }
    cancelled.cancel()
    do { _ = try await cancelled.value; throw CheckFailure("Expected cancellation") }
    catch is CancellationError { }

    // Fixture generated with ffmpeg's lavfi sine (440 Hz, 48 kHz, 1 second),
    // libopus at 16 kbps, with metadata removed. Contains no user audio.
    // A generated public-domain sine tone tests real Opus decoding, pre-skip/end trim,
    // and seeking, rather than merely asserting that the container parses.
    let source = try Data(contentsOf: Bundle.module.url(forResource: "tone", withExtension: "webm", subdirectory: "Fixtures")!)
    let compatible = try WebMPlayback.prepare(source)
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".caf")
    defer { try? FileManager.default.removeItem(at: url) }
    try compatible.write(to: url)
    let player = try AVAudioPlayer(data: compatible)
    try check(player.prepareToPlay())
    try check(abs(player.duration - 1) < 0.002)
    player.currentTime = 0.8
    try check(abs(player.currentTime - 0.8) < 0.002)
    let file = try AVAudioFile(forReading: url)
    let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096)!
    var count: AVAudioFramePosition = 0; var peak: Float = 0
    while count < file.length {
        try file.read(into: buffer, frameCount: AVAudioFrameCount(min(4096, file.length - count)))
        try check(buffer.frameLength > 0)
        count += AVAudioFramePosition(buffer.frameLength)
        if let samples = buffer.floatChannelData {
            for index in 0..<Int(buffer.frameLength) { peak = max(peak, abs(samples[0][index])) }
        }
    }
    try check(count == 48_000 && peak > 0.05 && peak < 0.5)
    file.framePosition = 38_400
    try file.read(into: buffer, frameCount: 4096)
    try check(buffer.frameLength == 4096)
    try check(buffer.floatChannelData.map { samples in
        (0..<4096).contains { abs(samples[0][$0]) > 0.05 }
    } == true)
    print("Passed WebM wrapping, malformed/unsupported input, cancellation, Opus decode, trim and seek checks.")
}
