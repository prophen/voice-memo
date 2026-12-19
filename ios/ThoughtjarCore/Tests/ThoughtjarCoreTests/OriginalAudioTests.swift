import Foundation
import ThoughtjarCore

let exportTone = try! Data(contentsOf: Bundle.module.url(forResource: "tone", withExtension: "webm", subdirectory: "Fixtures")!)

@MainActor func originalAudioChecks() async throws {
    let id = UUID()
    let tone = exportTone
    let original = try OriginalAudio(id: id, data: tone, contentType: "audio/webm;codecs=opus",
                                     expectedLength: Int64(tone.count), status: 200)
    let playback = try WebMPlayback.prepare(tone)
    try check(playback.starts(with: Data("caff".utf8)))
    try check(original.filename == "Thoughtjar-\(id.uuidString.lowercased()).webm")
    for (type, ext) in [("audio/mp4;codecs=mp4a.40.2", "m4a"), ("audio/ogg", "ogg"),
                        ("audio/mpeg", "mp3"), ("audio/wav", "wav")] {
        let file = try OriginalAudio(id: id, data: tone, contentType: type, expectedLength: -1, status: 200)
        try check(file.filename.hasSuffix("." + ext))
    }
    for (body, type, length, status) in [(tone, "text/html", -1, 200), (tone, "audio/webm", -1, 206),
                                         (tone, "audio/webm", 1, 200), (Data(), "audio/webm", 0, 200)] {
        do {
            _ = try OriginalAudio(id: id, data: body, contentType: type, expectedLength: Int64(length), status: status)
            throw CheckFailure("Expected invalid download rejection")
        } catch is URLError {}
    }

    let export = AudioExport()
    final class Session { var id = UUID(); var failures = 0 }
    let session = Session()
    func run(_ download: @escaping @MainActor () async throws -> OriginalAudio) async {
        let request = export.start(session: session.id, currentSession: { session.id },
                                   download: download, onFailure: { _ in session.failures += 1 })
        await request.value
    }
    await run { throw URLError(.notConnectedToInternet) }
    try check(export.failed && !export.loading && export.file == nil && session.failures == 1)
    await run { original }
    try check(!export.failed && !export.loading && export.file?.data == tone && export.file?.data != playback)
    export.cancel()
    try check(export.file == nil)
    // A transport can still return after cancellation or a credentials change.
    await run { export.cancel(); return original }
    try check(!export.failed && !export.loading && export.file == nil)
    await run { session.id = UUID(); return original }
    try check(!export.failed && !export.loading && export.file == nil)
    await run { session.id = UUID(); throw URLError(.userAuthenticationRequired) }
    try check(!export.failed && session.failures == 1)
    print("Passed original audio: unchanged WebM, formats, invalid responses, retry, cancellation and session isolation.")
}
