import Foundation
import Observation
import ThoughtjarCore

@MainActor @Observable final class AppModel {
    var account: Account?
    var memos: [Memo] = []
    var recordings: [LocalRecording] = []
    var message: String?
    private(set) var refreshWarning: String?
    var busy = false
    private(set) var isSyncing = false
    private(set) var syncingRecordingID: UUID?
    private var syncRequested = false
    #if DEBUG
    var pauseNextUpload = false {
        didSet { api?.pauseNextUpload = pauseNextUpload }
    }
    private(set) var uploadPauseProgress: String?
    private var pausedUploadTask: URLSessionTask?
    func resumeUpload() {
        let task = pausedUploadTask
        pausedUploadTask = nil; uploadPauseProgress = nil
        task?.resume()
    }
    func cancelPausedUpload() {
        let task = pausedUploadTask
        pausedUploadTask = nil; uploadPauseProgress = nil
        task?.cancel()
    }
    var pauseNextSync = false
    private(set) var syncPaused = false
    func resumeSync() async {
        syncPaused = false
        await sync()
    }
    #endif
    var hasMore = false
    let api: APIClient?
    let store: RecordingStore?
    let recorder: Recorder?
    private var syncer: RecordingSync?
    var server: String { api?.baseURL.absoluteString ?? "" }
    init() {
        do {
            let configured = Bundle.main.object(forInfoDictionaryKey: "ThoughtjarServerURL") as? String ?? "https://thoughtjar.app"
            guard let url = URL(string: configured) else { throw URLError(.badURL) }
            let client = try APIClient(baseURL: url)
            let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("Recordings", isDirectory: true)
            let storage = try RecordingStore(root: root)
            api = client; store = storage; recorder = Recorder(store: storage)
            syncer = RecordingSync(store: storage, api: client)
        } catch {
            api = nil; store = nil; recorder = nil; message = error.localizedDescription
        }
        #if DEBUG
        api?.uploadPauseChanged = { [weak self] task, sent, total in
            guard let self else { task?.cancel(); return }
            self.pauseNextUpload = false
            self.pausedUploadTask = task
            self.uploadPauseProgress = task == nil ? nil : "Paused during upload: \(sent) of \(total) bytes sent."
        }
        api?.uploadPauseMissed = { [weak self] in
            self?.message = "The upload finished too quickly to pause partway through. This attempt did not test an interrupted transfer. Try a longer recording."
        }
        syncer?.beforeConfirmation = { [weak self] in
            guard let self, self.pauseNextSync else { return }
            self.pauseNextSync = false
            self.syncPaused = true
            self.reloadLocal()
            throw DebugSyncPause()
        }
        #endif
        recorder?.onSaved = { [weak self] in
            guard let self else { return }
            self.reloadLocal()
            Task { await self.sync() }
        }
        recorder?.onError = { [weak self] in self?.message = $0 }
        do {
            if let session = try KeychainSession.load(server: server) {
                account = session.user; api?.token = session.token; reloadLocal()
            }
        } catch { message = error.localizedDescription }
    }
    func login(email: String, password: String) async {
        guard let api, !busy else { return }
        busy = true; defer { busy = false }
        do {
            let session = try await api.login(email: email, password: password)
            try KeychainSession.save(session, server: server)
            api.token = session.token; account = session.user; message = nil
            reloadLocal()
            try await loadLibrary()
        } catch { message = error.localizedDescription }
    }
    func logout() async {
        guard let api, !busy, !isSyncing, recorder?.isRecording != true, recorder?.isFinalizing != true else { return }
        busy = true; defer { busy = false }
        do {
            // Revocation failure leaves the session intact so it can be retried.
            try await api.logout()
            try clearSession()
        } catch { message = error.localizedDescription }
    }
    private func clearSession() throws {
        try KeychainSession.clear(server: server)
        #if DEBUG
        syncPaused = false; pauseNextSync = false; pauseNextUpload = false
        #endif
        api?.token = nil; account = nil; memos = []; recordings = []; message = nil; refreshWarning = nil
    }
    func reloadLocal() {
        guard let account, let store else { return }
        do { recordings = try store.recordings(ownerID: account.id, server: server) }
        catch { message = "Could not read saved recordings: \(error.localizedDescription)" }
    }
    func startRecording() async {
        guard let account, let recorder, !busy else { return }
        busy = true; defer { busy = false }
        do { try await recorder.start(ownerID: account.id, server: server); message = nil }
        catch { message = error.localizedDescription }
    }
    func refresh() async {
        guard !busy, !isSyncing, account != nil, recorder?.isRecording != true, recorder?.isFinalizing != true else { return }
        busy = true; defer { busy = false }
        reloadLocal()
        for item in recordings where item.phase == .recording {
            do { try await recorder?.recover(item) }
            catch { message = "An interrupted recording could not be recovered. Its file has been kept on this device." }
        }
        reloadLocal()
        do { _ = try await api?.account(); try await loadLibrary() }
        catch let error as APIError where error.status == 401 || error.status == 403 {
            do { try clearSession(); message = error.message } catch { message = error.localizedDescription }
        }
        catch { refreshWarning = "Could not refresh your library: \(error.localizedDescription) Your saved recordings are still on this iPhone. Pull to refresh to try again." }
    }
    private func loadLibrary() async throws {
        guard let api else { return }
        let page = try await api.list(); memos = page.memos; hasMore = page.hasMore
        refreshWarning = nil
    }
    func sync() async {
        #if DEBUG
        guard !syncPaused else { return }
        #endif
        // A save during an in-flight upload schedules another pass through the queue.
        if isSyncing { syncRequested = true; return }
        guard !busy, let account, let syncer else { return }
        reloadLocal()
        guard recordings.contains(where: { $0.phase == .pending || $0.phase == .uploaded }) else { return }
        isSyncing = true
        defer { isSyncing = false; syncingRecordingID = nil; reloadLocal() }
        message = nil
        do {
            repeat {
                syncRequested = false
                reloadLocal()
                let pending = recordings.filter { $0.phase == .pending || $0.phase == .uploaded }
                for item in pending {
                    syncingRecordingID = item.id
                    try await syncer.sync(item, ownerID: account.id, server: server)
                    reloadLocal()
                }
                syncingRecordingID = nil
                try await loadLibrary()
            } while syncRequested
        } catch {
            #if DEBUG
            if error is DebugSyncPause { return }
            #endif
            message = "Your recordings remain on this device. \(error.localizedDescription)"
        }
    }
}
