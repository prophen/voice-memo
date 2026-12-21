import Foundation

/// Files are retained until explicit removal; failed uploads never delete audio.
@MainActor public final class RecordingStore {
    public let root: URL
    public init(root: URL) throws {
        self.root = root
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        #if os(iOS)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: root.path)
        #endif
    }
    public func audioURL(_ id: UUID) -> URL { root.appendingPathComponent(id.uuidString).appendingPathExtension("m4a") }
    public func playbackURL(for item: LocalRecording, ownerID: String, server: String) -> URL? {
        guard item.ownerID == ownerID, item.server == server,
              item.phase != .recording, item.phase != .discarding else { return nil }
        return audioURL(item)
    }
    public func audioURL(_ item: LocalRecording) -> URL {
        root.appendingPathComponent(item.id.uuidString).appendingPathExtension(item.format.rawValue)
    }
    @discardableResult public func saveImport(_ audio: AudioImport, ownerID: String, server: String) throws -> LocalRecording {
        var item = LocalRecording(ownerID: ownerID, server: server)
        item.importedFormat = audio.format
        item.durationMs = audio.durationMs
        item.phase = .pending
        let file = audioURL(item)
        try audio.original.write(to: file, options: .atomic)
        do { try save(item) }
        catch {
            try? FileManager.default.removeItem(at: file)
            throw error
        }
        return item
    }
    public func save(_ recording: LocalRecording) throws {
        let data = try JSONEncoder().encode(recording)
        try data.write(to: root.appendingPathComponent(recording.id.uuidString).appendingPathExtension("json"), options: .atomic)
    }
    public func startRecording<Recorder>(ownerID: String, server: String, start: (URL) throws -> Recorder) throws -> (LocalRecording, Recorder) {
        let item = LocalRecording(ownerID: ownerID, server: server)
        try save(item) // Persist ownership before opening the microphone.
        do {
            return (item, try start(audioURL(item)))
        } catch {
            try remove(item)
            throw error
        }
    }
    public func remove(_ item: LocalRecording) throws {
        // Remove audio first: a failed cleanup leaves a durable discarding marker.
        let audio = audioURL(item)
        if FileManager.default.fileExists(atPath: audio.path) { try FileManager.default.removeItem(at: audio) }
        try FileManager.default.removeItem(at: root.appendingPathComponent(item.id.uuidString).appendingPathExtension("json"))
    }
    public func removeAccount(ownerID: String, server: String) throws {
        for recording in try allRecordings(ownerID: ownerID, server: server) {
            try remove(recording)
        }
        for pending in try pendingDeletions(ownerID: ownerID, server: server) {
            let file = root.appendingPathComponent(pending.marker.uuidString).appendingPathExtension("deletion")
            try FileManager.default.removeItem(at: file)
        }
    }
    public func pendingDeletions(ownerID: String, server: String) throws -> [MemoDeletion] {
        try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "deletion" }
            .map { try JSONDecoder().decode(MemoDeletion.self, from: Data(contentsOf: $0)) }
            .filter { $0.ownerID == ownerID && $0.server == server }
    }
    public func recordings(ownerID: String, server: String) throws -> [LocalRecording] {
        let blocked = Set(try pendingDeletions(ownerID: ownerID, server: server).map(\.id))
        return try allRecordings(ownerID: ownerID, server: server).filter { !blocked.contains($0.id) }
    }
    fileprivate func allRecordings(ownerID: String, server: String) throws -> [LocalRecording] {
        try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "json" }
            .map { try JSONDecoder().decode(LocalRecording.self, from: Data(contentsOf: $0)) }
            .filter { $0.ownerID == ownerID && $0.server == server }
            .sorted { $0.createdAt > $1.createdAt }
    }
}
#if DEBUG
public struct DebugSyncPause: Error { public init() {} }
#endif

@MainActor public final class RecordingSync {
    #if DEBUG
    public var beforeConfirmation: (() throws -> Void)?
    public var uploadStage: ((DebugUploadDiagnostics.Stage) -> Void)?
    public var syncFinished: ((Error?) -> Void)?
    #endif
    private let store: RecordingStore
    private let api: any MemoTransport
    private var active = Set<UUID>()
    public init(store: RecordingStore, api: any MemoTransport) { self.store = store; self.api = api }
    public func sync(_ recording: LocalRecording, ownerID: String, server: String) async throws {
        do {
            try await performSync(recording, ownerID: ownerID, server: server)
            #if DEBUG
            syncFinished?(nil)
            #endif
        } catch {
            #if DEBUG
            syncFinished?(error)
            #endif
            throw error
        }
    }
    private func performSync(_ recording: LocalRecording, ownerID: String, server: String) async throws {
        guard recording.ownerID == ownerID, recording.server == server else {
            throw APIError(status: 403, message: "Sign in to the account that recorded this memo.")
        }
        guard let durable = try store.recordings(ownerID: ownerID, server: server).first(where: { $0.id == recording.id }),
              durable.phase != .discarding, durable.phase != .synced else { return }
        guard recording.phase != .recording, recording.phase != .synced, recording.phase != .discarding, !active.contains(recording.id) else { return }
        active.insert(recording.id); defer { active.remove(recording.id) }
        var item = recording
        // Reconcile before retrying: the previous confirmation response may have been lost.
        var remote: Memo?
        #if DEBUG
        uploadStage?(.lookup)
        #endif
        do { remote = try await api.memo(id: item.id) }
        catch let error as APIError where error.status == 404 { remote = nil }
        if remote?.status == "ready" {
            item.phase = .synced; try store.save(item); return
        }
        if remote == nil || (remote?.status == "uploading" && item.phase != .uploaded) {
            #if DEBUG
            uploadStage?(.preparing)
            #endif
            let file = store.audioURL(item)
            let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard size > 0, size <= AudioImport.maxBytes, (1...AudioImport.maxDurationMs).contains(item.durationMs) else {
                throw APIError(status: 400, message: "Recording must contain audio and be no longer than 15 minutes or 15 MB.")
            }
            #if DEBUG
            uploadStage?(.signing)
            #endif
            let upload = try await api.presign(item, size: size)
            #if DEBUG
            uploadStage?(.uploading)
            #endif
            try await api.upload(file: file, format: item.format, to: upload.url)
            #if DEBUG
            uploadStage?(.saving)
            #endif
            item.phase = .uploaded; try store.save(item)
        }
        #if DEBUG
        try beforeConfirmation?()
        uploadStage?(.confirming)
        #endif
        let confirmed = try await api.confirm(id: item.id)
        if confirmed.status == "ready" { item.phase = .synced; try store.save(item) }
        if confirmed.status == "error" {
            throw APIError(status: 502, message: confirmed.error ?? "Audio is saved. Retry processing shortly.")
        }
    }
}

/// The caller serializes this operation against sync. A durable intent is saved
/// before networking, so relaunch or a lost response cannot resurrect the upload.
@MainActor public struct RecordingDiscard {
    public static func run(id: UUID, ownerID: String, server: String, store: RecordingStore,
                           api: any MemoDiscardTransport, localSelection: LocalRecording? = nil) async throws {
        var local = try store.recordings(ownerID: ownerID, server: server).first { $0.id == id }
        if let localSelection, local != localSelection || !localSelection.canDiscard {
            throw APIError(status: 409, message: "This recording changed. Review it again before discarding.")
        }
        if var item = local {
            guard item.phase != .recording else { throw APIError(status: 409, message: "Finish recording before discarding.") }
            item.phase = .discarding; try store.save(item); local = item
        }
        try await api.discard(id: id)
        do {
            _ = try await api.memo(id: id)
            // Processing won the atomic server race. Retain local audio but stop
            // the upload queue from trying to recreate or discard this identity.
            if var item = local { item.phase = .synced; try store.save(item) }
            throw APIError(status: 409, message: "This thought is already processing or ready and was not discarded. Refresh its details.")
        } catch let error as APIError where error.status == 404 { }
        if let local { try store.remove(local) }
    }
}

/// Freeze the selection while the dialog is open, even if the view refreshes.
public struct MemoDeletionPrompt {
    public private(set) var selection: MemoDeletion?
    public init() {}
    public mutating func present(_ target: MemoDeletion) { selection = target }
    public mutating func cancel() { selection = nil }
    public mutating func confirm() -> MemoDeletion? {
        defer { selection = nil }
        return selection
    }
}

/// Confirmed deletions are retried explicitly, never by the upload queue.
/// Keep a separate marker even for web memos: storage cleanup can fail
/// after the memo has disappeared from the server's list.
public struct MemoDeletion: Codable, Identifiable, Sendable {
    public let id: UUID
    public let ownerID: String
    public let server: String
    public let title: String
    fileprivate let marker: UUID

    public init(id: UUID, ownerID: String, server: String, title: String) {
        self.id = id; self.ownerID = ownerID; self.server = server; self.title = title
        marker = UUID()
    }

    @MainActor public func confirm(ownerID: String, server: String, store: RecordingStore,
                                   api: any MemoDeleteTransport) async throws {
        guard self.ownerID == ownerID, self.server == server else {
            throw APIError(status: 409, message: "Reopen this memo in its original account.")
        }
        let local = try store.allRecordings(ownerID: ownerID, server: server).first { $0.id == id }
        guard local?.phase != .recording else {
            throw APIError(status: 409, message: "Finish recording before deleting.")
        }
        let pending = try store.pendingDeletions(ownerID: ownerID, server: server).first { $0.id == id } ?? self
        let file = store.root.appendingPathComponent(pending.marker.uuidString).appendingPathExtension("deletion")
        try JSONEncoder().encode(pending).write(to: file, options: .atomic)
        try await api.deleteMemo(id: id)
        if let local { try store.remove(local) }
        try FileManager.default.removeItem(at: file)
    }
}
