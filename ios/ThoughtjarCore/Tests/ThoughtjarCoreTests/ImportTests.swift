import Foundation
import ThoughtjarCore

// 8 kHz mono PCM silence. An optional RIFF JUNK chunk pads to the exact byte limit.
private func silence(frames: Int, bytes: Int? = nil) -> Data {
    let count = 44 + frames * 2
    var data = Data("RIFF".utf8)
    func number(_ value: Int) {
        withUnsafeBytes(of: UInt32(value).littleEndian) { data.append(contentsOf: $0) }
    }
    number((bytes ?? count) - 8)
    data.append(contentsOf: "WAVEfmt ".utf8)
    number(16); number(0x10001); number(8000); number(16000); number(0x100002)
    if let bytes {
        data.append(contentsOf: "JUNK".utf8)
        number(bytes - count - 8)
        data.append(Data(count: bytes - count - 8))
    }
    data.append(contentsOf: "data".utf8)
    number(frames * 2)
    data.append(Data(count: frames * 2))
    return data
}

@MainActor func importChecks(fixtures: String? = nil) async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let storage = root.appendingPathComponent("recordings")
    let store = try RecordingStore(root: storage)
    let server = "https://example.invalid"
    let limit = 15 * 1024 * 1024
    let frames = 900 * 8000
    let url = root.appendingPathComponent("silence.WAV")
    let original = silence(frames: frames, bytes: limit)
    try original.write(to: url)
    let audio = try await AudioImport.read(url)
    try FileManager.default.removeItem(at: url)
    let item = try store.saveImport(audio, ownerID: "alice", server: server)
    try check(item.durationMs == 900_000 && item.phase == .pending && item.format == .wav)
    let reopened = try RecordingStore(root: storage)
    try check(try reopened.recordings(ownerID: "alice", server: server) == [item])
    try check(try reopened.recordings(ownerID: "bob", server: server).isEmpty)
    try check(try reopened.recordings(ownerID: "alice", server: "other").isEmpty)
    let transport = Transport()
    transport.interruptUpload = true
    let sync = RecordingSync(store: reopened, api: transport)
    do {
        try await sync.sync(item, ownerID: "alice", server: server)
        throw CheckFailure("Expected offline import")
    } catch is URLError { }
    try check(try Data(contentsOf: reopened.audioURL(item)) == original)
    transport.interruptUpload = false
    try await sync.sync(item, ownerID: "alice", server: server)
    try check(transport.uploadIDs == [item.id, item.id] && transport.uploadedFormat == .wav)
    try reopened.remove(item)

    func reject(_ data: Data, _ ext: String, _ reason: AudioImport.Failure) async throws {
        let bad = root.appendingPathComponent("bad." + ext)
        try data.write(to: bad)
        do {
            _ = try await AudioImport.read(bad)
            throw CheckFailure("Unexpected import: " + ext)
        } catch let error as AudioImport.Failure { try check(error == reason) }
    }
    try await reject(Data(), "wav", .size)
    try await reject(original + Data([0]), "wav", .size)
    try await reject(silence(frames: frames + 1), "wav", .duration)
    try await reject(silence(frames: 8000), "mp3", .invalid)
    try await reject(silence(frames: 8000), "txt", .invalid)
    for format in RecordingFormat.allCases {
        try await reject(Data("not audio".utf8), format.rawValue, .invalid)
    }
    try check(try FileManager.default.contentsOfDirectory(atPath: storage.path).isEmpty)

    if let fixtures {
        let chapters = URL(fileURLWithPath: fixtures).appendingPathComponent("chapters.m4a")
        _ = try await AudioImport.read(chapters)
        let opus = root.appendingPathComponent("voice.opus")
        try FileManager.default.copyItem(at: URL(fileURLWithPath: fixtures).appendingPathComponent("tone.ogg"), to: opus)
        let alias = try await AudioImport.read(opus)
        let ogg = try store.saveImport(alias, ownerID: "alice", server: server)
        try check(ogg.format == .ogg)
        try store.remove(ogg)
        let gap = URL(fileURLWithPath: fixtures).appendingPathComponent("gap.webm")
        try await reject(Data(contentsOf: gap), "webm", .invalid)
        for format in RecordingFormat.allCases {
            let source = URL(fileURLWithPath: fixtures).appendingPathComponent("tone." + format.rawValue)
            let bytes = try Data(contentsOf: source)
            let input = try await AudioImport.read(source)
            let imported = try store.saveImport(input, ownerID: "alice", server: server)
            try check(imported.format == format && abs(imported.durationMs - 1000) < 100)
            try check(try Data(contentsOf: store.audioURL(imported)) == bytes)
            try store.remove(imported)
            if format == .ogg || format == .webm {
                try await reject(Data(bytes.dropLast()), format.rawValue, .invalid)
            }
        }
    }
    print("Passed Files import, limits, account isolation and offline retry checks.")
}
