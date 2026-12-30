import Foundation
import ThoughtjarCore

@MainActor final class Transport: MemoTransport, MemoDiscardTransport, MemoDeleteTransport {
    var deletionIDs: [UUID] = []
    enum DeletionFailure { case rejected, lostResponse }
    var deletionFailure: DeletionFailure?
    var remoteIDs = Set<UUID>()
    func deleteMemo(id: UUID) async throws {
        deletionIDs.append(id)
        if deletionFailure == .rejected { throw APIError(status: 503, message: "Try again") }
        remoteIDs.remove(id)
        if remote?.id == id.uuidString { remote = nil }
        if deletionFailure == .lostResponse { throw URLError(.networkConnectionLost) }
    }
    var remote: Memo?
    var uploaded = 0
    var uploadedFormat: RecordingFormat?
    var confirmationIDs: [UUID] = []
    var confirmations: Int { confirmationIDs.count }
    var processingError: String?
    var loseConfirmation = false
    var interruptUpload = false
    var uploadIDs: [UUID] = []
    var failDiscard = false
    var discardIDs: [UUID] = []
    var lookupIDs: [UUID] = []
    var retainRemoteOnDiscard = false
    func discard(id: UUID) async throws {
        discardIDs.append(id)
        if failDiscard { throw URLError(.networkConnectionLost) }
        if !retainRemoteOnDiscard { remote = nil }
    }
    func memo(id: UUID) async throws -> Memo {
        lookupIDs.append(id)
        guard let remote else { throw APIError(status: 404, message: "Missing") }; return remote
    }
    func presign(_ recording: LocalRecording, size: Int) async throws -> Upload {
        uploadIDs.append(recording.id)
        return try JSONDecoder().decode(Upload.self, from: Data("{\"memoId\":\"\(recording.id.uuidString)\",\"url\":\"https://storage.example/upload\"}".utf8))
    }
    func upload(file: URL, format: RecordingFormat, to: URL) async throws {
        uploadedFormat = format
        uploaded += 1
        if interruptUpload { throw URLError(.networkConnectionLost) }
    }
    func confirm(id: UUID) async throws -> Memo {
        confirmationIDs.append(id)
        if let processingError {
            let data = try JSONSerialization.data(withJSONObject: [
                "id": id.uuidString, "createdAt": "2026-12-08", "durationMs": 1000,
                "status": "error", "error": processingError, "canRetry": true
            ])
            let failed = try JSONDecoder().decode(Memo.self, from: data)
            remote = failed
            return failed
        }
        let memo = try JSONDecoder().decode(Memo.self, from: Data("{\"id\":\"\(id.uuidString)\",\"createdAt\":\"2026-12-08\",\"status\":\"ready\",\"title\":\"Test\",\"transcript\":\"Hello\",\"durationMs\":1000,\"canRetry\":false}".utf8))
        remote = memo
        if loseConfirmation { throw URLError(.networkConnectionLost) }
        return memo
    }
}
@MainActor private func processingRecoveryChecks() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    let api = Transport()
    let sync = RecordingSync(store: store, api: api)
    let progress = RecordingProgress()
    let server = "https://example.invalid"
    var item = LocalRecording(ownerID: "alice", server: server)
    item.phase = .pending
    item.durationMs = 1000
    let audio = Data("synthetic audio".utf8)
    try audio.write(to: store.audioURL(item))
    try store.save(item)

    func attempt(_ recording: LocalRecording) async throws {
        try await progress.track(recording.id) {
            try await sync.sync(recording, ownerID: "alice", server: server)
        }
    }
    func retained(_ phase: LocalRecording.Phase) throws -> LocalRecording {
        let records = try store.recordings(ownerID: "alice", server: server)
        try check(records.map(\.id) == [item.id])
        let saved = try require(records.first)
        try check(saved.phase == phase)
        try check(Data(contentsOf: store.audioURL(saved)) == audio)
        return saved
    }

    api.processingError = "Your recording is saved. Please retry shortly."
    do {
        try await attempt(item)
        throw CheckFailure("Expected a processing error")
    } catch let error as APIError {
        try check(error.status == 502 && error.message == api.processingError)
    }
    let uploaded = try retained(.uploaded)
    let failed = try await api.memo(id: item.id)
    try check(failed.id == item.id.uuidString && failed.isUnfinished && failed.canRetry)
    try check(progress.summary([uploaded]) == "Needs attention: 1")
    try check(api.uploadIDs == [item.id] && api.uploaded == 1)
    try check(api.confirmationIDs == [item.id])

    api.processingError = nil
    try await attempt(uploaded)
    let synced = try retained(.synced)
    let ready = try await api.memo(id: item.id)
    try check(ready.id == failed.id && ready.status == "ready" && !ready.canRetry && ready.error == nil)
    try check(progress.summary([synced]).isEmpty)
    try check(api.uploadIDs == [item.id] && api.uploaded == 1)
    try check(api.confirmationIDs == [item.id, item.id])
    print("Passed processing error recovery: one upload, same memo, retained audio.")
}

@MainActor private func recordingProgressChecks() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    let api = Transport()
    let sync = RecordingSync(store: store, api: api)
    let progress = RecordingProgress()
    let server = "https://example.invalid"
    var item = LocalRecording(ownerID: "alice", server: server)
    item.phase = .pending
    item.durationMs = 1000
    try store.save(item)
    let audio = Data("synthetic".utf8)
    try audio.write(to: store.audioURL(item.id))
    var queued = LocalRecording(ownerID: "alice", server: server)
    queued.phase = .pending
    try check(progress.summary([item, queued]) == "Waiting: 2")

    api.interruptUpload = true
    do {
        try await progress.track(item.id) {
            try check(progress.summary([item, queued]) == "Syncing: 1 · Waiting: 1")
            try check(progress.status(item).contains("Syncing"))
            try await sync.sync(item, ownerID: "alice", server: server)
        }
        throw CheckFailure("Expected interrupted upload")
    } catch let error as URLError { try check(error.code == .networkConnectionLost) }
    try check(progress.summary([item, queued]) == "Needs attention: 1 · Waiting: 1")
    try check(progress.status(item).contains("export"))
    try check(progress.status(queued).contains("waiting to upload"))
    try check(RecordingProgress().summary([item]) == "Waiting: 1")

    api.interruptUpload = false
    api.loseConfirmation = true
    do {
        try await progress.track(item.id) {
            try check(progress.summary([item]) == "Syncing: 1")
            try await sync.sync(item, ownerID: "alice", server: server)
        }
        throw CheckFailure("Expected lost confirmation")
    } catch let error as URLError { try check(error.code == .networkConnectionLost) }
    let uploaded = try require(store.recordings(ownerID: "alice", server: server).first)
    try check(uploaded.phase == .uploaded && progress.status(uploaded).contains("Sync failed"))
    try check(RecordingProgress().status(uploaded).contains("waiting for processing"))
    try await progress.track(item.id) {
        try await sync.sync(uploaded, ownerID: "alice", server: server)
    }
    let retained = try require(store.recordings(ownerID: "alice", server: server).first)
    try check(retained.phase == .synced && progress.summary([retained]).isEmpty)
    try check(progress.summary([uploaded]) == "Waiting: 1")
    try check(api.uploadIDs == [item.id, item.id])
    try check(Data(contentsOf: store.audioURL(item.id)) == audio)
    queued.phase = .discarding
    try check(progress.status(queued).contains("Discard pending"))
    try await progress.track(queued.id) {
        try check(progress.status(queued) == "Finishing discard…")
    }
    #if DEBUG
    do { try await progress.track(item.id) { throw DebugSyncPause() } }
    catch is DebugSyncPause { }
    try check(progress.summary([uploaded]) == "Waiting: 1")
    #endif
    print("Passed recording progress, interruption and same-ID recovery checks.")
}

@MainActor func memoDeletionChecks() async throws {
    for failure in [Transport.DeletionFailure.rejected, .lostResponse] {
        try await checkDeletionRetry(failure)
    }
    print("Passed synthetic deletion: cancel, scope mismatch, rejection, lost response, retry, stale sync and store reopen.")
}

@MainActor private func checkDeletionRetry(_ failure: Transport.DeletionFailure) async throws {
    let server = "https://example.invalid"
    for phase in [LocalRecording.Phase.pending, .uploaded, .synced, .discarding] {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try RecordingStore(root: root)
        var item = LocalRecording(ownerID: "alice", server: server)
        item.phase = phase; item.durationMs = 1000
        let other = LocalRecording(ownerID: "alice", server: server)
        let bob = LocalRecording(ownerID: "bob", server: server)
        let bytes = Data("disposable audio".utf8)
        for recording in [item, other, bob] {
            try store.save(recording)
            try bytes.write(to: store.audioURL(recording.id))
        }
        let api = Transport()
        _ = try await api.confirm(id: item.id)
        let siblings: Set<UUID> = [other.id, bob.id]
        api.remoteIDs = siblings.union([item.id])
        let target = MemoDeletion(id: item.id, ownerID: "alice", server: server, title: "Synthetic")
        var prompt = MemoDeletionPrompt()
        prompt.present(target)
        prompt.cancel()
        try check(prompt.confirm() == nil)
        try check(api.deletionIDs.isEmpty && api.remote != nil)
        try check(try store.pendingDeletions(ownerID: "alice", server: server).isEmpty)
        try check(try store.recordings(ownerID: "alice", server: server).contains(item))
        prompt.present(target)
        let selected = try require(prompt.confirm())
        try check(prompt.confirm() == nil)
        for (owner, origin) in [("bob", server), ("alice", "https://other.invalid")] {
            do {
                try await selected.confirm(ownerID: owner, server: origin, store: store, api: api)
                throw CheckFailure("Wrong scope accepted")
            } catch let error as APIError { try check(error.status == 409) }
        }
        try check(api.deletionIDs.isEmpty)
        api.deletionFailure = failure
        do {
            try await selected.confirm(ownerID: "alice", server: server, store: store, api: api)
            throw CheckFailure("Expected deletion failure")
        } catch let error as APIError where failure == .rejected {
            try check(error.status == 503)
            try check(api.remote?.id == item.id.uuidString && api.remoteIDs == siblings.union([item.id]))
        } catch is URLError where failure == .lostResponse {
            try check(api.remote == nil && api.remoteIDs == siblings)
        }
        try check(api.deletionIDs == [item.id])
        let reopened = try RecordingStore(root: root)
        try check(try Data(contentsOf: reopened.audioURL(item.id)) == bytes)
        try check(try reopened.pendingDeletions(ownerID: "bob", server: server).isEmpty)
        try check(try reopened.pendingDeletions(ownerID: "alice", server: "https://other.invalid").isEmpty)
        try check(try reopened.recordings(ownerID: "alice", server: server) == [other])
        let sync = RecordingSync(store: reopened, api: api)
        try await sync.sync(item, ownerID: "alice", server: server)
        let retry = try require(reopened.pendingDeletions(ownerID: "alice", server: server).first)
        try check(api.deletionIDs == [item.id] && retry.id == item.id)
        api.deletionFailure = nil
        prompt.present(retry)
        let confirmedRetry = try require(prompt.confirm())
        try await confirmedRetry.confirm(ownerID: "alice", server: server, store: reopened, api: api)
        try check(api.remote == nil && api.remoteIDs == siblings)
        let finalStore = try RecordingStore(root: root)
        try await RecordingSync(store: finalStore, api: api).sync(item, ownerID: "alice", server: server)
        try check(api.deletionIDs == [item.id, item.id] && api.uploadIDs.isEmpty && api.confirmations == 1)
        try check(!FileManager.default.fileExists(atPath: finalStore.audioURL(item.id).path))
        try check(try finalStore.pendingDeletions(ownerID: "alice", server: server).isEmpty)
        try check(try finalStore.recordings(ownerID: "alice", server: server) == [other])
        try check(try finalStore.recordings(ownerID: "bob", server: server) == [bob])
        for kept in [other, bob] { try check(try Data(contentsOf: finalStore.audioURL(kept.id)) == bytes) }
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
@MainActor func failedStartsLeaveNoInterruptedRecording() throws {
    enum StartFailure: Error { case microphoneUnavailable }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    let server = "https://example.com"
    let (existing, audio) = try store.startRecording(ownerID: "alice", server: server) { url in
        try check(try store.recordings(ownerID: "alice", server: server).count == 1)
        try Data("audio".utf8).write(to: url)
        return url
    }
    for createsPartialAudio in [false, true] {
        do {
            _ = try store.startRecording(ownerID: "alice", server: server) { url in
                if createsPartialAudio { try Data("header".utf8).write(to: url) }
                throw StartFailure.microphoneUnavailable
            }
            throw CheckFailure("Expected recording startup failure")
        } catch StartFailure.microphoneUnavailable { }
        let reopened = try RecordingStore(root: root)
        try check(try reopened.recordings(ownerID: "alice", server: server) == [existing])
        try check(try Data(contentsOf: audio) == Data("audio".utf8))
        try check(try FileManager.default.contentsOfDirectory(atPath: root.path).count == 2)
    }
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
    let sync = RecordingSync(store: store, api: api)
    #if DEBUG
    var stages: [DebugUploadDiagnostics.Stage] = []
    var diagnostics = DebugUploadDiagnostics()
    sync.uploadStage = { stages.append($0); diagnostics.enter($0) }
    sync.syncFinished = { diagnostics.finish(error: $0) }
    #endif
    do {
        try await sync.sync(item, ownerID: item.ownerID, server: item.server)
        throw CheckFailure("Expected interrupted upload")
    } catch is URLError { }
    #if DEBUG
    try check(stages == [.lookup, .preparing, .signing, .uploading])
    try check(diagnostics.bytes == nil && diagnostics.outcome?.contains("before reaching the pause") == true)
    #endif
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
private func uploadingMemo(_ item: LocalRecording) throws -> Memo {
    try JSONDecoder().decode(Memo.self, from: Data("{\"id\":\"\(item.id.uuidString)\",\"createdAt\":\"2026-12-09\",\"status\":\"uploading\",\"durationMs\":1000,\"canRetry\":false}".utf8))
}
@MainActor private func pausedUpload(in store: RecordingStore, api: Transport, sync: RecordingSync) async throws -> LocalRecording {
    var item = LocalRecording(ownerID: "alice", server: "https://example.com")
    item.phase = .pending; item.durationMs = 1000
    try store.save(item)
    try Data("audio".utf8).write(to: store.audioURL(item.id))
    sync.beforeConfirmation = { throw DebugSyncPause() }
    do {
        try await sync.sync(item, ownerID: item.ownerID, server: item.server)
        throw CheckFailure("Expected debug pause")
    } catch is DebugSyncPause { }
    try check(api.uploaded == 1 && api.confirmations == 0)
    let reopened = try RecordingStore(root: store.root)
    let saved = try require(reopened.recordings(ownerID: item.ownerID, server: item.server).first)
    try check(saved.phase == .uploaded)
    try check(FileManager.default.fileExists(atPath: reopened.audioURL(item.id).path))
    return saved
}
@MainActor func pauseBeforeConfirmationPreservesRetry() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let api = Transport()
    let store = try RecordingStore(root: root)
    let sync = RecordingSync(store: store, api: api)
    let item = try await pausedUpload(in: store, api: api, sync: sync)
    // The server has the upload reservation, but no transcript yet.
    api.remote = try uploadingMemo(item)
    sync.beforeConfirmation = nil
    try await sync.sync(item, ownerID: item.ownerID, server: item.server)
    try check(api.uploaded == 1 && api.confirmations == 1)
    try check(try store.recordings(ownerID: item.ownerID, server: item.server).first?.phase == .synced)
}
#if os(macOS) || os(Linux)
@MainActor private func leaveOfflineDiscard(in root: URL) async throws {
    let store = try RecordingStore(root: root)
    let api = Transport()
    let item = try await pausedUpload(in: store, api: api, sync: RecordingSync(store: store, api: api))
    api.remote = try uploadingMemo(item)
    api.failDiscard = true
    do {
        try await RecordingDiscard.run(id: item.id, ownerID: item.ownerID, server: item.server, store: store, api: api, localSelection: item)
        throw CheckFailure("Expected offline discard failure")
    } catch let error as URLError where error.code == .networkConnectionLost { }
    try check(api.discardIDs == [item.id] && api.uploaded == 1 && api.confirmations == 0)
}

@MainActor private func discardAfterProcessExit() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let writer = Process()
    writer.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
    writer.arguments = ["--leave-offline-discard", root.path]
    try writer.run()
    writer.waitUntilExit()
    try check(writer.terminationStatus == 0)

    let store = try RecordingStore(root: root)
    let owner = "alice", server = "https://example.com"
    let item = try require(store.recordings(ownerID: owner, server: server).first)
    try check(item.phase == .discarding)
    try check(try Data(contentsOf: store.audioURL(item)) == Data("audio".utf8))
    let api = Transport()
    api.remote = try uploadingMemo(item)
    var stale = item
    stale.phase = .uploaded
    let sync = RecordingSync(store: store, api: api)
    try await sync.sync(stale, ownerID: owner, server: server)
    try check(api.lookupIDs.isEmpty)
    try await RecordingDiscard.run(id: item.id, ownerID: owner, server: server, store: store, api: api)
    try check(api.discardIDs == [item.id] && api.remote == nil)
    try await sync.sync(stale, ownerID: owner, server: server)
    try check(api.lookupIDs == [item.id])
    try check(api.uploadIDs.isEmpty && api.uploaded == 0 && api.confirmations == 0)
    try check(try RecordingStore(root: root).recordings(ownerID: owner, server: server).isEmpty)
    try check(!FileManager.default.fileExists(atPath: store.audioURL(item).path))
}
#endif
#endif
func memoLibraryStates() throws {
    let decoder = JSONDecoder()
    let empty = try decoder.decode(MemoPage.self, from: Data(#"{"memos":[],"hasMore":false}"#.utf8))
    let saved = try decoder.decode(MemoPage.self, from: Data(#"{"memos":[{"id":"saved","createdAt":"today","status":"ready","durationMs":1000,"canRetry":false}],"hasMore":false}"#.utf8))
    try check(MemoLibraryState(page: nil, refreshFailed: false) == .loading)
    try check(MemoLibraryState(page: nil, refreshFailed: true) == .unavailable)
    try check(MemoLibraryState(page: saved, refreshFailed: false) == .populated)
    try check(MemoLibraryState(page: saved, refreshFailed: true) == .populated)
    try check(MemoLibraryState(page: empty, refreshFailed: false) == .empty)
}
func savedDraftChecks() throws {
    let memo = try JSONDecoder().decode(Memo.self, from: Data(#"""
    {"id":"garden","createdAt":"today","status":"ready","durationMs":1000,"canRetry":false,"actions":[
        {"id":"empty","content":" \n "},
        {"id":"missing","content":null},
        {"id":"latest","kind":"todo","content":"Water seedlings","created_at":"2026-12-18T12:00:00Z"},
        {"id":"post","kind":"x_post","content":"First sprouts!"},
        {"id":"outline","kind":"blog_outline","content":"Seed starting"},
        {"id":"older","kind":"todo","content":"  Sow basil\nLabel pots 🌱\n"},
        {"id":"other","kind":"future","content":"Keep this too"}
    ]}
    """#.utf8))
    let drafts = memo.savedDrafts
    try check(drafts.map(\.title) == ["To-do list", "X post draft", "Blog outline", "To-do list", "Draft"])
    try check(drafts.selectedDraft(id: nil)?.createdAt == "2026-12-18T12:00:00Z")
    try check(drafts.selectedDraft(id: "older")?.content == "  Sow basil\nLabel pots 🌱\n")
    let refreshed = drafts.filter { $0.id != "older" }
    try check(refreshed.selectedDraft(id: "older")?.id == "latest")
    try check(refreshed.selectedDraft(id: "post")?.content == "First sprouts!")
}

func memoMetadataAndQuotes() throws {
    let decoder = JSONDecoder()
    let old = try decoder.decode(Memo.self, from: Data(#"{"id":"old","createdAt":"2026-12-09","status":"ready","durationMs":1000,"canRetry":false}"#.utf8))
    try check(old.tags == nil && old.actions == nil && old.quoteRange == nil)
    try check(old.savedDrafts.selectedDraft(id: nil) == nil)
    let full = try decoder.decode(Memo.self, from: Data(#"{"id":"full","createdAt":"2026-12-09","status":"error","durationMs":1000,"canRetry":true,"tags":["idea"],"mood":"hopeful","energy":"high","audioContentType":"audio/webm","shareToken":null,"actions":[{"id":"draft","kind":"todo","content":"Try it","created_at":"today"}],"pullQuote":"A good thought.","transcript":"Before. A  good\nthought. After."}"#.utf8))
    let range = try require(full.quoteRange)
    try check(String(full.transcript![range]) == "A  good\nthought.")
    try check(full.actions?.first?.kind == "todo" && full.mood == "hopeful" && !full.canDiscard)
    let absent = try decoder.decode(Memo.self, from: Data(#"{"id":"missing","createdAt":"today","status":"uploading","durationMs":0,"canRetry":true,"tags":null,"pullQuote":"Not in text","transcript":"Different words"}"#.utf8))
    try check(absent.quoteRange == nil && absent.isUnfinished)
}
@MainActor func localReviewChecks() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    let api = Transport()
    let server = "https://example.invalid"
    var item = LocalRecording(ownerID: "alice", server: server)
    var sibling = LocalRecording(ownerID: "alice", server: server)
    sibling.phase = .pending
    sibling.importedFormat = .mp3
    let other = LocalRecording(ownerID: "bob", server: server)
    for recording in [item, sibling, other] {
        try store.save(recording)
        try Data(recording.id.uuidString.utf8).write(to: store.audioURL(recording))
    }
    for phase in [LocalRecording.Phase.recording, .discarding, .synced, .uploaded, .pending] {
        item.phase = phase
        try store.save(item)
        try check(item.canDiscard == (phase == .pending || phase == .uploaded))
        let url = store.playbackURL(for: item, ownerID: "alice", server: server)
        try check(url == (phase == .recording || phase == .discarding ? nil : store.audioURL(item.id)))
        if !item.canDiscard {
            do {
                try await RecordingDiscard.run(id: item.id, ownerID: "alice", server: server, store: store, api: api, localSelection: item)
                throw CheckFailure("Accepted ineligible recording")
            } catch let error as APIError { try check(error.status == 409) }
        }
    }
    let reopened = try RecordingStore(root: root)
    let file = try require(reopened.playbackURL(for: item, ownerID: "alice", server: server))
    try check(try Data(contentsOf: file) == Data(item.id.uuidString.utf8))
    for (owner, origin) in [("bob", server), ("alice", "https://other.invalid")] {
        try check(reopened.playbackURL(for: item, ownerID: owner, server: origin) == nil)
        do {
            try await RecordingDiscard.run(id: item.id, ownerID: owner, server: origin, store: reopened, api: api, localSelection: item)
            throw CheckFailure("Accepted wrong account or server")
        } catch let error as APIError { try check(error.status == 409) }
    }
    var synced = item; synced.phase = .synced
    try reopened.save(synced)
    do {
        try await RecordingDiscard.run(id: item.id, ownerID: "alice", server: server, store: reopened, api: api, localSelection: item)
        throw CheckFailure("Accepted stale selection")
    } catch let error as APIError { try check(error.status == 409) }
    try check(api.discardIDs.isEmpty)
    try reopened.save(item)
    try await RecordingDiscard.run(id: item.id, ownerID: "alice", server: server, store: reopened, api: api, localSelection: item)
    try check(api.discardIDs == [item.id] && !FileManager.default.fileExists(atPath: file.path))
    for kept in [sibling, other] {
        try check(try reopened.recordings(ownerID: kept.ownerID, server: server) == [kept])
        try check(try Data(contentsOf: reopened.audioURL(kept)) == Data(kept.id.uuidString.utf8))
    }
    let imported = try require(reopened.playbackURL(for: sibling, ownerID: "alice", server: server))
    try check(imported.pathExtension == "mp3" && imported == reopened.audioURL(sibling))
    let elsewhere = LocalRecording(ownerID: "alice", server: "https://other.invalid")
    try reopened.save(elsewhere)
    try reopened.removeAccount(ownerID: "alice", server: server)
    try reopened.removeAccount(ownerID: "alice", server: server)
    try check(!FileManager.default.fileExists(atPath: imported.path))
    try check(try reopened.recordings(ownerID: "alice", server: server).isEmpty)
    try check(try reopened.recordings(ownerID: "alice", server: elsewhere.server) == [elsewhere])
    try check(try reopened.recordings(ownerID: "bob", server: server) == [other])
}

@MainActor func discardSurvivesFailureAndCannotResurrect() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    var item = LocalRecording(ownerID: "alice", server: "https://example.com")
    item.phase = .pending; item.durationMs = 1000
    try store.save(item); try Data("audio".utf8).write(to: store.audioURL(item.id))
    let api = Transport(); api.failDiscard = true
    do {
        try await RecordingDiscard.run(id: item.id, ownerID: item.ownerID, server: item.server, store: store, api: api, localSelection: item)
        throw CheckFailure("Expected discard failure")
    } catch is URLError { }
    let reopened = try RecordingStore(root: root)
    let marked = try require(reopened.recordings(ownerID: item.ownerID, server: item.server).first)
    try check(marked.phase == .discarding)
    try check(try Data(contentsOf: reopened.audioURL(item.id)) == Data("audio".utf8))
    try await RecordingSync(store: reopened, api: api).sync(marked, ownerID: item.ownerID, server: item.server)
    try await RecordingSync(store: reopened, api: api).sync(item, ownerID: item.ownerID, server: item.server)
    try check(api.uploaded == 0 && api.confirmations == 0)
    api.failDiscard = false
    try await RecordingDiscard.run(id: item.id, ownerID: item.ownerID, server: item.server, store: reopened, api: api)
    try check(try reopened.recordings(ownerID: item.ownerID, server: item.server).isEmpty)
    try check(!FileManager.default.fileExists(atPath: reopened.audioURL(item.id).path))
    // Repeated discard after a lost response stays idempotent.
    try await RecordingDiscard.run(id: item.id, ownerID: item.ownerID, server: item.server, store: reopened, api: api)
    try store.save(item); try Data("audio".utf8).write(to: store.audioURL(item.id))
    api.remote = try await api.confirm(id: item.id); api.retainRemoteOnDiscard = true
    do {
        try await RecordingDiscard.run(id: item.id, ownerID: item.ownerID, server: item.server, store: store, api: api)
        throw CheckFailure("Expected processing race")
    } catch let error as APIError { try check(error.status == 409) }
    try check(FileManager.default.fileExists(atPath: store.audioURL(item.id).path))
    try check(try store.recordings(ownerID: item.ownerID, server: item.server).first?.phase == .synced)
}

private final class AudioProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let authorized = request.value(forHTTPHeaderField: "Authorization") == "Bearer test-token"
        let clean = request.url?.query == nil && request.value(forHTTPHeaderField: "Cookie") == nil
        let oversized = request.url!.path.contains("00000000-0000-0000-0000-000000000001")
        let original = request.url!.path == "/api/mobile/v1/memos/00000000-0000-0000-0000-000000000002/audio"
        let body = original ? exportTone : Data("audio".utf8)
        let response = HTTPURLResponse(url: request.url!, statusCode: authorized && clean ? 200 : 401, httpVersion: nil,
            headerFields: ["Content-Length": oversized ? "15728641" : String(body.count), "Content-Type": "audio/webm"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() { }
}
@MainActor func privateAudioContract() async throws {
    let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [AudioProtocol.self]
    let api = try APIClient(baseURL: URL(string: "https://example.com")!, token: "test-token", session: URLSession(configuration: config))
    let id = UUID(uuidString: "00000000-0000-0000-0000-000000000002")!
    let original = try await api.originalAudio(id: id)
    try check(original.data == exportTone)
    try check(original.filename.hasSuffix(".webm"))
    let data = try await api.audio(id: UUID())
    try check(data == Data("audio".utf8))
    do { _ = try await api.audio(id: UUID(uuidString: "00000000-0000-0000-0000-000000000001")!); throw CheckFailure("Expected size limit") }
    catch let error as APIError { try check(error.status == 413) }
    // Reading existing audio works before consent. Upload and generated
    // speech must fail locally, before any request reaches the transport.
    let pending = LocalRecording(ownerID: "alice", server: api.baseURL.absoluteString)
    do { _ = try await api.presign(pending, size: 100); throw CheckFailure("Upload without consent") }
    catch let error as APIError { try check(error.status == 412) }
    do { _ = try await api.confirm(id: id); throw CheckFailure("Processing without consent") }
    catch let error as APIError { try check(error.status == 412) }
    do { _ = try await api.speech("Hello", voice: .marin); throw CheckFailure("Speech without consent") }
    catch let error as APIError { try check(error.status == 412) }
    api.processingAllowed = true
    for voice in PipVoice.allCases {
        let speech = try await api.speech("Hello", voice: voice)
        try check(speech == Data("audio".utf8))
    }
    api.token = "expired"
    try check(!api.processingAllowed)
    do { _ = try await api.originalAudio(id: id); throw CheckFailure("Expected export auth refusal") }
    catch let error as APIError { try check(error.status == 401) }
    api.token = nil
    do { _ = try await api.speech("Hello", voice: .marin); throw CheckFailure("Expected expired speech auth") }
    catch let error as APIError { try check(error.status == 401) }
    do { _ = try await api.audio(id: UUID()); throw CheckFailure("Expected expired auth") }
    catch let error as APIError { try check(error.status == 401) }
}
struct CheckFailure: Error { let message: String; init(_ message: String) { self.message = message } }
func check(_ value: @autoclosure () throws -> Bool, file: StaticString = #fileID, line: UInt = #line) throws {
    guard try value() else { throw CheckFailure("Assertion failed at \(file):\(line)") }
}
func require<T>(_ value: T?) throws -> T {
    guard let value else { throw CheckFailure("Missing value") }; return value
}
func recordControlReadiness() throws {
    for reason in ["Checking account…", "Refreshing memos…"] {
        let waiting = RecordControl(recording: false, finalizing: false, busyReason: reason)
        try check(!waiting.enabled && waiting.label == reason)
    }
    let ready = RecordControl(recording: false, finalizing: false, busyReason: nil)
    try check(ready.enabled && ready.label == "Record")
    let active = RecordControl(recording: true, finalizing: false, busyReason: "Starting microphone…")
    try check(active.enabled && active.label == "Stop and save")
    let saving = RecordControl(recording: false, finalizing: true, busyReason: nil)
    try check(!saving.enabled && saving.label == "Saving…")
}

func signInEmailChecks() throws {
    for address in ["", "not-an-email", "a@b", "a..b@example.com", "a b@example.com", "@example.com"] {
        try check(validatedSignInEmail(address) == nil)
    }
    let address = "QA+test.1@example.invalid"
    try check(validatedSignInEmail("  \(address)\n") == address)
    let limit = String(repeating: "a", count: 242) + "@example.com"
    try check(validatedSignInEmail(limit) == limit)
    try check(validatedSignInEmail("x" + limit) == nil)
}
#if DEBUG
private func debugUploadDiagnosticsChecks() throws {
    var test = DebugUploadDiagnostics()
    test.enter(.signing)
    test.finish(error: APIError(status: 503, message: "private server detail"))
    try check(test.stage == .signing && test.bytes == nil)
    try check(test.outcome?.contains("HTTP 503") == true && test.outcome?.contains("private") == false)

    test = DebugUploadDiagnostics()
    test.enter(.uploading)
    test.report(.init(sent: 0, expected: -1), didPause: false)
    try check(!test.paused && test.bytes?.description.contains("unknown total") == true)
    test.report(.init(sent: 7, expected: 100), didPause: true)
    test.report(.init(sent: 12, expected: 100), didPause: false)
    try check(test.paused && test.bytes?.sent == 12)
    test.resume()
    try check(!test.paused)
    test.report(.init(sent: 25, expected: 100), didPause: false)
    test.finish(error: URLError(.networkConnectionLost))
    test.report(.init(sent: 100, expected: 100), didPause: false)
    try check(test.bytes == DebugUploadBytes(sent: 25, expected: 100))
    try check(test.pauseBytes == DebugUploadBytes(sent: 7, expected: 100))
    try check(test.stage == .uploading && test.outcome?.contains("after reaching the pause") == true)
}

@MainActor private func debugUploadBodyChecks() throws {
    for size in [3, 49_153, 600_001] {
        let audio = Data((0..<size).map { UInt8(truncatingIfNeeded: $0) })
        let body = try DebugUploadBody(audio: audio)
        body.input.open()
        defer { body.close(); body.input.close() }
        var received = Data()
        func drain(to target: Int) throws {
            let deadline = Date().addingTimeInterval(3)
            var buffer = [UInt8](repeating: 0, count: 8192)
            while received.count < target && Date() < deadline {
                RunLoop.main.run(until: Date().addingTimeInterval(0.001))
                if body.input.hasBytesAvailable {
                    let count = body.input.read(&buffer, maxLength: 8192)
                    try check(count > 0)
                    received.append(contentsOf: buffer.prefix(count))
                }
            }
            try check(received == audio.prefix(target))
        }
        let prefix = min(size / 2, 256 * 1024)
        body.resume()
        try drain(to: prefix)
        try check(!body.observe(sent: 0))
        try check(!body.observe(sent: Int64(size)))
        try check(body.observe(sent: Int64(max(1, prefix / 2))))
        try check(!body.observe(sent: Int64(prefix)))
        RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        try check(!body.input.hasBytesAvailable && !body.finishedWriting)
        body.resume()
        body.resume()
        try drain(to: size)
        try check(body.finishedWriting)
    }
    let cancelled = try DebugUploadBody(audio: Data([1, 2]))
    cancelled.close()
    cancelled.resume()
    try check(!cancelled.observe(sent: 1) && !cancelled.finishedWriting)
}
#endif

@main struct CoreChecks {
    @MainActor static func main() async throws {
        #if DEBUG
        if CommandLine.arguments.dropFirst() == ["--local-upload"] {
            try await localUploadChecks()
            print("Passed isolated upload checks.")
            return
        }
        #endif
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--playback-takeover"] {
            try await playbackTakeoverChecks()
            if CommandLine.arguments.dropFirst() == ["--playback-takeover"] { return }
        }
        #if DEBUG && (os(macOS) || os(Linux))
        if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--leave-offline-discard" {
            try await leaveOfflineDiscard(in: URL(fileURLWithPath: CommandLine.arguments[2]))
            return
        }
        if CommandLine.arguments.count == 1 || CommandLine.arguments.dropFirst() == ["--local-review"] {
            try await discardAfterProcessExit()
            print("Passed uploaded memo discard recovery after process exit.")
        }
        #endif
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--memo-polling"] {
            try await memoPollingChecks()
            print("Passed automatic memo completion and polling stop checks.")
            if CommandLine.arguments.dropFirst() == ["--memo-polling"] { return }
        }
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--export"] {
            try await originalAudioChecks()
            if CommandLine.arguments.dropFirst() == ["--export"] {
                try await privateAudioContract()
                try await localReviewChecks()
                print("Passed private audio transport and local selection checks.")
                return
            }
        }
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--signup"] {
            try await signupChecks()
            if CommandLine.arguments.dropFirst() == ["--signup"] { return }
        }
        #if DEBUG
        let midUpload = CommandLine.arguments.dropFirst() == ["--mid-upload"]
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--upload"] || midUpload {
            try debugUploadDiagnosticsChecks()
            try debugUploadBodyChecks()
            if midUpload {
                try await interruptedUploadRetainsAudioAndRetriesSameMemo()
                print("Passed Debug mid-upload diagnostics, stream and interrupted retry checks.")
                return
            }
            if CommandLine.arguments.dropFirst() == ["--upload"] {
                try await interruptedUploadRetainsAudioAndRetriesSameMemo()
                try await pauseBeforeConfirmationPreservesRetry()
                print("Passed Debug upload body, interrupted retry and confirmation checks.")
                return
            }
        }
        #endif
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--sample"] {
            try sampleMemoChecks()
            if CommandLine.arguments.dropFirst() == ["--sample"] { return }
        }
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--local-review"] {
            try await localReviewChecks()
            print("Passed local playback selection and scoped discard checks.")
            if CommandLine.arguments.dropFirst() == ["--local-review"] {
                try await discardSurvivesFailureAndCannotResurrect()
                try await interruptedUploadRetainsAudioAndRetriesSameMemo()
                try durableAccountIsolation()
                try failedStartsLeaveNoInterruptedRecording()
                print("Passed offline retention, recovery and discard retry checks.")
                return
            }
        }
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--processing-recovery"] {
            try await processingRecoveryChecks()
            if CommandLine.arguments.dropFirst() == ["--processing-recovery"] { return }
        }
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--recording-progress"] {
            try await recordingProgressChecks()
            if CommandLine.arguments.dropFirst() == ["--recording-progress"] { return }
        }
        if CommandLine.arguments.dropFirst().first == "--imports" {
            try await importChecks(fixtures: CommandLine.arguments.dropFirst(2).first)
            return
        }
        if CommandLine.arguments.dropFirst().isEmpty { try await importChecks() }
        try await ageAccessChecks()
        try await memoLibraryChecks()
        print("Passed memo filters, pagination, local dates and account reset checks.")
        if CommandLine.arguments.dropFirst() == ["--library"] { return }
        if CommandLine.arguments.dropFirst() == ["--pip"] {
            try await pipChecks()
            try await privateAudioContract()
            print("Passed bearer audio and Pip speech checks.")
            return
        }
        if CommandLine.arguments.dropFirst().isEmpty || CommandLine.arguments.dropFirst() == ["--deletion"] {
            try await memoDeletionChecks()
            if CommandLine.arguments.dropFirst() == ["--deletion"] { return }
        }
        try transcriptEmailChecks()
        print("Passed transcript email and retry checks.")
        if CommandLine.arguments.dropFirst() == ["--email"] { return }
        try await memoSharingChecks()
        print("Passed public memo preview and sharing checks.")
        if CommandLine.arguments.dropFirst() == ["--sharing"] { return }
        try savedDraftChecks()
        try reminderChecks()
        try await draftDeletionChecks()
        try await draftGenerationChecks()
        print("Passed draft generation, retry, selection, copy and deletion checks.")
        if CommandLine.arguments.dropFirst() == ["--drafts"] { return }
        try await microphoneChecks()
        try failedStartsLeaveNoInterruptedRecording()
        print("Passed microphone ownership and recording startup checks.")
        if CommandLine.arguments.dropFirst() == ["--microphone"] { return }
        try recordControlReadiness()
        print("Passed Record control readiness checks.")
        try signInEmailChecks()
        try memoLibraryStates()
        print("Passed memo library state checks.")
        try await pipChecks()
        try playbackFailureChecks()
        try memoMetadataAndQuotes()
        try await discardSurvivesFailureAndCannotResurrect()
        try await privateAudioContract()
        print("Passed metadata/quote, durable discard/race, and private audio/auth/size checks.")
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
        try await webMPlaybackChecks()
    }
}
