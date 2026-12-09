import Foundation
import ThoughtjarCore

@MainActor private final class Transport: MemoTransport {
    var remote: Memo?
    var uploaded = 0
    var confirmations = 0
    var loseConfirmation = false
    var interruptUpload = false
    var uploadIDs: [UUID] = []
    func memo(id: UUID) async throws -> Memo {
        guard let remote else { throw APIError(status: 404, message: "Missing") }; return remote
    }
    func presign(_ recording: LocalRecording, size: Int) async throws -> Upload {
        uploadIDs.append(recording.id)
        return try JSONDecoder().decode(Upload.self, from: Data("{\"memoId\":\"\(recording.id.uuidString)\",\"url\":\"https://storage.example/upload\"}".utf8))
    }
    func upload(file: URL, to: URL) async throws {
        uploaded += 1
        if interruptUpload { throw URLError(.networkConnectionLost) }
    }
    func confirm(id: UUID) async throws -> Memo {
        confirmations += 1
        let memo = try JSONDecoder().decode(Memo.self, from: Data("{\"id\":\"\(id.uuidString)\",\"createdAt\":\"2026-12-08\",\"status\":\"ready\",\"title\":\"Test\",\"transcript\":\"Hello\",\"durationMs\":1000,\"canRetry\":false}".utf8))
        remote = memo
        if loseConfirmation { throw URLError(.networkConnectionLost) }
        return memo
    }
}
@MainActor func durableAccountIsolation() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    let recording = LocalRecording(ownerID: "alice", server: "https://example.com")
    try store.save(recording)
    let reopened = try RecordingStore(root: root)
    try check(try reopened.recordings(ownerID: "alice", server: recording.server) == [recording])
    try check(try reopened.recordings(ownerID: "bob", server: recording.server).isEmpty)
    try check(try reopened.recordings(ownerID: "alice", server: "https://other.example").isEmpty)
}
@MainActor func lostConfirmationDoesNotDuplicateUpload() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    var recording = LocalRecording(ownerID: "alice", server: "https://example.com")
    recording.phase = .pending; recording.durationMs = 1000
    try store.save(recording); try Data("audio".utf8).write(to: store.audioURL(recording.id))
    let api = Transport(); api.loseConfirmation = true
    let sync = RecordingSync(store: store, api: api)
    do { try await sync.sync(recording, ownerID: "alice", server: recording.server); throw CheckFailure("Expected lost response") }
    catch is URLError { }
    let saved = try require(store.recordings(ownerID: "alice", server: recording.server).first)
    try check(saved.phase == .uploaded)
    try await sync.sync(saved, ownerID: "alice", server: recording.server)
    try check(api.uploaded == 1)
    try check(try store.recordings(ownerID: "alice", server: recording.server).first?.phase == .synced)
    try check(FileManager.default.fileExists(atPath: store.audioURL(recording.id).path))
}
@MainActor func interruptedUploadRetainsAudioAndRetriesSameMemo() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    var item = LocalRecording(ownerID: "alice", server: "https://example.com")
    item.phase = .pending; item.durationMs = 1000
    try store.save(item)
    let audio = Data("retained audio".utf8)
    try audio.write(to: store.audioURL(item.id))
    let api = Transport(); api.interruptUpload = true
    do {
        try await RecordingSync(store: store, api: api).sync(item, ownerID: item.ownerID, server: item.server)
        throw CheckFailure("Expected interrupted upload")
    } catch is URLError { }
    let reopened = try RecordingStore(root: root)
    let saved = try require(reopened.recordings(ownerID: item.ownerID, server: item.server).first)
    try check(saved.phase == .pending && api.confirmations == 0)
    try check(try Data(contentsOf: reopened.audioURL(item.id)) == audio)
    api.interruptUpload = false
    try await RecordingSync(store: reopened, api: api).sync(saved, ownerID: item.ownerID, server: item.server)
    try check(api.uploadIDs == [item.id, item.id])
    try check(api.uploaded == 2 && api.confirmations == 1)
    try check(try reopened.recordings(ownerID: item.ownerID, server: item.server).first?.phase == .synced)
}
@MainActor func cannotUploadToDifferentAccount() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root); let api = Transport()
    var recording = LocalRecording(ownerID: "alice", server: "https://example.com"); recording.phase = .pending
    do { try await RecordingSync(store: store, api: api).sync(recording, ownerID: "bob", server: recording.server); throw CheckFailure("Expected account rejection") }
    catch let error as APIError { try check(error.status == 403) }
    try check(api.uploaded == 0)
}
@MainActor func rejectsInsecureServer() throws {
    for origin in ["http://example.com", "https://example.com/path"] {
        do { _ = try APIClient(baseURL: URL(string: origin)!); throw CheckFailure("Accepted insecure origin") }
        catch is APIError { }
    }
}
#if DEBUG
@MainActor func pauseBeforeConfirmationPreservesRetry() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    var item = LocalRecording(ownerID: "alice", server: "https://example.com")
    item.phase = .pending; item.durationMs = 1000
    try store.save(item)
    try Data("audio".utf8).write(to: store.audioURL(item.id))
    let api = Transport()
    let sync = RecordingSync(store: store, api: api)
    sync.beforeConfirmation = { throw DebugSyncPause() }
    do {
        try await sync.sync(item, ownerID: item.ownerID, server: item.server)
        throw CheckFailure("Expected debug pause")
    } catch is DebugSyncPause { }
    try check(api.uploaded == 1 && api.confirmations == 0)
    let reopened = try RecordingStore(root: root)
    let saved = try require(reopened.recordings(ownerID: item.ownerID, server: item.server).first)
    try check(saved.phase == .uploaded)
    try check(FileManager.default.fileExists(atPath: reopened.audioURL(item.id).path))
    // The server has the upload reservation, but no transcript yet.
    api.remote = try JSONDecoder().decode(Memo.self, from: Data("{\"id\":\"\(item.id.uuidString)\",\"createdAt\":\"2026-12-09\",\"status\":\"uploading\",\"durationMs\":1000,\"canRetry\":false}".utf8))
    sync.beforeConfirmation = nil
    try await sync.sync(saved, ownerID: item.ownerID, server: item.server)
    try check(api.uploaded == 1 && api.confirmations == 1)
    try check(try reopened.recordings(ownerID: item.ownerID, server: item.server).first?.phase == .synced)
}
#endif
struct CheckFailure: Error { let message: String; init(_ message: String) { self.message = message } }
func check(_ value: @autoclosure () throws -> Bool) throws {
    guard try value() else { throw CheckFailure("Assertion failed") }
}
func require<T>(_ value: T?) throws -> T {
    guard let value else { throw CheckFailure("Missing value") }; return value
}
@main struct CoreChecks {
    @MainActor static func main() async throws {
        try durableAccountIsolation()
        try await lostConfirmationDoesNotDuplicateUpload()
        try await cannotUploadToDifferentAccount()
        try rejectsInsecureServer()
        try await interruptedUploadRetainsAudioAndRetriesSameMemo()
        #if DEBUG
        try await pauseBeforeConfirmationPreservesRetry()
        print("Passed debug pause/retry check.")
        #endif
        print("Passed 5 Swift core checks: durable storage, account isolation, lost-response recovery, HTTPS configuration, interrupted-upload recovery.")
    }
}
