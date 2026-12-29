import Foundation
import AVFoundation
import Observation
import ThoughtjarCore

@MainActor @Observable final class AppModel {
    let plusStore = PlusStore()
    var cloudSignupConfirmed = false
    var declaredLocalMinorBand: MinorAgeBand?
    let playback = MemoPlayback()
    let pip = PipConversation()
    #if LIVE_PIP || (DEBUG && LOCAL_PIP)
    let pipCall = PipCallController()
    var callActive: Bool { pipCall.active }
    #else
    var callActive: Bool { false }
    #endif
    #if DEBUG && LOCAL_PIP
    func signInSample(_ id: String = "practice") {
        let fields: [String: Any] = ["id": id, "email": id + "@example.invalid", "verified": true]
        let data = try! JSONSerialization.data(withJSONObject: fields)
        api?.token = UUID().uuidString
        account = try! JSONDecoder().decode(Account.self, from: data)
        message = nil
    }
    #endif
    private(set) var audioSessionID = UUID()
    var account: Account? {
        didSet {
            restoreProcessingChoice()
            guard oldValue?.id != account?.id else { return }
            plusStore.reset()
            audioSessionID = UUID()
            pendingDeletions = []
            #if LIVE_PIP || (DEBUG && LOCAL_PIP)
            pipCall.end()
            #endif
            library.reset()
            refreshWarning = nil
            pip.reset()
            playback.stop(clearCache: true)
        }
    }
    private(set) var processingChoice: Bool?
    var processingAllowed: Bool { processingChoice == true }

    private func permissionKey(_ owner: String) -> String {
        "openAIProcessing.v1." + server + "|" + owner
    }

    private func restoreProcessingChoice() {
        #if LOCAL_UPLOAD || LOCAL_PIP
        processingChoice = true
        #else
        processingChoice = account.flatMap { UserDefaults.standard.object(forKey: permissionKey($0.id)) as? Bool }
        #endif
        api?.processingAllowed = processingAllowed
    }

    func setProcessingAllowed(_ allowed: Bool) {
        guard let owner = account?.id, !busy, !callActive, !allowed || !isSyncing else { return }
        UserDefaults.standard.set(allowed, forKey: permissionKey(owner))
        restoreProcessingChoice()
        if allowed {
            Task { await sync() }
        } else {
            pip.reset()
        }
    }

    let library = MemoLibrary()
    var libraryState: MemoLibraryState {
        if library.state == .loading && refreshWarning != nil { return .unavailable }
        return library.state
    }
    var recordings: [LocalRecording] = []
    private(set) var pendingDeletions: [MemoDeletion] = []
    var deletedIDs: Set<UUID> { library.deletedIDs }
    var message: String?
    var deletionError: String?
    private(set) var refreshWarning: String?
    private(set) var busyReason: String?
    var busy: Bool { busyReason != nil }
    private(set) var isSyncing = false
    private(set) var recordingProgress = RecordingProgress()
    private var syncRequested = false
    #if DEBUG
    var pauseNextUpload = false {
        didSet {
            api?.pauseNextUpload = pauseNextUpload
            if pauseNextUpload { uploadTest = DebugUploadDiagnostics() }
        }
    }
    private(set) var uploadTest = DebugUploadDiagnostics()
    private var pausedUploadTask: URLSessionTask?
    func resumeUpload() {
        pausedUploadTask = nil; uploadTest.resume()
        #if targetEnvironment(simulator) && !LOCAL_PIP && !LOCAL_UPLOAD
        if Self.simulatingUpload {
            uploadTest.report(.init(sent: 25, expected: 100), didPause: false)
            finishSimulatedUpload(.networkConnectionLost)
            return
        }
        #endif
        api?.resumeDebugUpload()
    }
    func cancelPausedUpload() {
        let task = pausedUploadTask
        pausedUploadTask = nil; uploadTest.resume()
        task?.cancel()
        #if targetEnvironment(simulator) && !LOCAL_PIP && !LOCAL_UPLOAD
        if Self.simulatingUpload { finishSimulatedUpload(.cancelled) }
        #endif
    }
    var pauseNextSync = false
    private(set) var syncPaused = false
    func resumeSync() async {
        syncPaused = false
        await sync()
    }
    #endif
    let api: APIClient?
    let store: RecordingStore?
    let recorder: Recorder?
    private var syncer: RecordingSync?
    var server: String { api?.baseURL.absoluteString ?? "" }
    #if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP && !LOCAL_UPLOAD
    static let simulatingUpload = ProcessInfo.processInfo.arguments.contains("-simulateUploadPause")

    func simulateUpload(partial: Bool) {
        guard Self.simulatingUpload, pauseNextUpload, !uploadTest.paused else { return }
        uploadTest.enter(.uploading)
        if partial {
            uploadTest.report(.init(sent: 7, expected: 100), didPause: true)
        } else {
            finishSimulatedUpload(.notConnectedToInternet)
        }
    }

    private func finishSimulatedUpload(_ code: URLError.Code) {
        uploadTest.finish(error: URLError(code))
        pauseNextUpload = false
    }

    init(offlineAPI: APIClient, account: Account, store: RecordingStore? = nil) {
        api = offlineAPI
        self.store = store; recorder = nil
        self.account = account
        restoreProcessingChoice()
    }
    #endif
    init() {
        #if DEBUG && targetEnvironment(simulator) && !LOCAL_PIP && !LOCAL_UPLOAD
        if Self.simulatingUpload {
            api = nil; store = nil; recorder = nil
            pauseNextUpload = true
            return
        }
        if ProcessInfo.processInfo.arguments.contains("-uiTestTeenAge") {
            api = nil; store = nil; recorder = nil
            return
        }
        if OfflineAudioExport.listeningFixture {
            let client = OfflineAudioExport.makeClient()
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            let fixture = try! RecordingStore(root: folder)
            api = client
            store = fixture
            recorder = nil
            account = OfflineAudioExport.account
            let sample = Bundle.main.url(forResource: "sample-memo", withExtension: "m4a")!
            for owner in [OfflineAudioExport.account.id, "other"] {
                var item = LocalRecording(ownerID: owner, server: client.baseURL.absoluteString)
                item.phase = .pending
                try! FileManager.default.copyItem(at: sample, to: fixture.audioURL(item))
                try! fixture.save(item)
            }
            return
        }
        if OfflineAudioExport.enabled {
            api = OfflineAudioExport.makeClient()
            store = nil; recorder = nil
            account = OfflineAudioExport.account
            restoreProcessingChoice()
            return
        }
        #endif
        #if DEBUG && LOCAL_PIP
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [LocalService.self]
        api = try! APIClient(baseURL: URL(string: "https://local.invalid")!, session: URLSession(configuration: config))
        store = nil; recorder = nil
        LocalService.app = self
        signInSample()
        #else
        do {
            #if LOCAL_UPLOAD
            guard Bundle.main.bundleIdentifier == "app.thoughtjar.uploadtest",
                  let origin = Bundle.main.object(forInfoDictionaryKey: "UploadTestOrigin") as? String,
                  let authority = Bundle.main.object(forInfoDictionaryKey: "UploadTestCA") as? Data
            else { throw URLError(.badURL) }
            let trust = try UploadTrust(origin: origin, authority: authority)
            let client = try APIClient.localUploadTest(origin: origin, delegate: trust)
            let directory = "UploadTestRecordings"
            #else
            let configured = Bundle.main.object(forInfoDictionaryKey: "ThoughtjarServerURL") as? String ?? "https://thoughtjar.app"
            guard let url = URL(string: configured) else { throw URLError(.badURL) }
            let client = try APIClient(baseURL: url)
            let directory = "Recordings"
            #endif
            let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent(directory, isDirectory: true)
            let storage = try RecordingStore(root: root)
            api = client; store = storage; recorder = Recorder(store: storage)
            syncer = RecordingSync(store: storage, api: client)
        } catch {
            api = nil; store = nil; recorder = nil; message = error.localizedDescription
        }
        #if DEBUG
        syncer?.uploadStage = { [weak self] stage in
            guard let self, self.pauseNextUpload else { return }
            if stage == .lookup { self.uploadTest = DebugUploadDiagnostics() }
            self.uploadTest.enter(stage)
        }
        api?.uploadProgress = { [weak self] bytes, task in
            guard let self else { task?.cancel(); return }
            if let task { self.pausedUploadTask = task }
            self.uploadTest.report(bytes, didPause: task != nil)
        }
        syncer?.syncFinished = { [weak self] error in
            guard let self, self.pauseNextUpload else { return }
            self.pausedUploadTask = nil
            self.uploadTest.finish(error: error)
            if error != nil || self.api?.pauseNextUpload == false { self.pauseNextUpload = false }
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
        #if LOCAL_UPLOAD
        guard api != nil else { return }
        #endif
        do {
            if let store { try finishAccountCleanup(store: store) }
            if let session = try KeychainSession.load(server: server), session.user.verified {
                account = session.user; api?.token = session.token; reloadLocal()
            }
        } catch { message = error.localizedDescription }
        #endif
        #if LIVE_PIP || (DEBUG && LOCAL_PIP)
        pipCall.model = self
        #endif
        restoreProcessingChoice()
        api?.authorizationChanged = { [weak self] in
            #if DEBUG && LOCAL_PIP
            self?.restoreProcessingChoice()
            #endif
            self?.audioSessionID = UUID()
            self?.playback.stop(clearCache: true)
            #if LIVE_PIP || (DEBUG && LOCAL_PIP)
            self?.pipCall.end()
            #endif
        }
    }
    func login(email: String, password: String) async throws {
        guard let api, !busy, !isSyncing else { return }
        busyReason = "Signing in…"; defer { busyReason = nil }
        let session = try await api.login(email: email, password: password)
        try KeychainSession.save(session, server: server)
        playback.stop(clearCache: true)
        api.token = session.token; account = session.user; message = nil
        if session.user.cloudRestricted == true {
            api.accessSuspended = true
            reloadLocal()
            return
        }
        busyReason = "Loading memos…"
        reloadLocal()
        do { try await loadLibrary() }
        catch { reportRefreshFailure(error) }
    }
    #if !LOCAL_UPLOAD && !LOCAL_PIP
    func loginForAccountControl(email: String, password: String, band: MinorAgeBand?) async throws {
        guard let api, !busy, !isSyncing else { return }
        busyReason = "Signing in for account access…"; defer { busyReason = nil }
        api.accessSuspended = true
        let session = try await api.loginForAccountControl(email: email, password: password, band: band)
        try KeychainSession.save(session, server: server)
        playback.stop(clearCache: true)
        api.token = session.token; account = session.user; message = nil
        reloadLocal()
    }
    #endif
    private var cleanupKey: String { "deletedAccounts." + server }

    private func finishAccountCleanup(store: RecordingStore) throws {
        let defaults = UserDefaults.standard
        guard let owners = defaults.stringArray(forKey: cleanupKey) else { return }
        if let session = try KeychainSession.load(server: server), owners.contains(session.user.id) {
            try KeychainSession.clear(server: server)
        }
        for owner in owners {
            defaults.removeObject(forKey: permissionKey(owner))
            try store.removeAccount(ownerID: owner, server: server)
        }
        defaults.removeObject(forKey: cleanupKey)
    }

    // Persist before sending so even process termination during the POST is recoverable.
    private struct PendingClosure: Codable {
        let owner: String
        let server: String
        let requestID: UUID
        let created: Date

        @MainActor func file(in store: RecordingStore) -> URL {
            store.root.appendingPathComponent(requestID.uuidString).appendingPathExtension("closure")
        }
    }

    private func pendingClosures(in store: RecordingStore) throws -> [PendingClosure] {
        let files = try FileManager.default.contentsOfDirectory(at: store.root, includingPropertiesForKeys: nil)
        return try files.filter { $0.pathExtension == "closure" }.compactMap { file in
            let item = try JSONDecoder().decode(PendingClosure.self, from: Data(contentsOf: file))
            guard item.server == server, item.file(in: store) == file else { return nil }
            return item
        }
    }

    private func completeClosure(_ item: PendingClosure, store: RecordingStore) {
        let defaults = UserDefaults.standard
        defaults.set((defaults.stringArray(forKey: cleanupKey) ?? []) + [item.owner], forKey: cleanupKey)
        do {
            if account?.id == item.owner { try clearSession() }
            try finishAccountCleanup(store: store)
            try FileManager.default.removeItem(at: item.file(in: store))
            message = "Account deleted."
        } catch {
            if account?.id == item.owner { api?.token = nil; account = nil; recordings = [] }
            message = "Account deleted. Reopen Thoughtjar to retry cleanup on this iPhone."
        }
    }

    private func recoverClosures() async {
        guard let api, let store, let pending = try? pendingClosures(in: store) else { return }
        for item in pending {
            do {
                if try await api.deletionConfirmed(owner: item.owner, requestID: item.requestID) {
                    completeClosure(item, store: store)
                } else if Date().timeIntervalSince(item.created) > 90 * 86400 {
                    // Expiry is never permission to erase audio.
                    try FileManager.default.removeItem(at: item.file(in: store))
                }
            } catch {
                // Retry on the next foreground refresh, including while signed out.
                continue
            }
        }
    }

    func deleteAccount(password: String) async {
        guard let api, let store, let owner = account?.id, !busy, !isSyncing, !callActive,
              recorder?.isRecording != true, recorder?.isFinalizing != true else { return }
        deletionError = nil
        busyReason = "Deleting account…"
        defer { busyReason = nil }
        do {
            let previous = try pendingClosures(in: store).first { $0.owner == owner }
            let item = previous ?? PendingClosure(owner: owner, server: server, requestID: UUID(), created: Date())
            try JSONEncoder().encode(item).write(to: item.file(in: store), options: .atomic)
            do {
                try await api.deleteAccount(password: password, requestID: item.requestID)
            } catch {
                if previous == nil, let failure = error as? APIError, [400, 401, 403, 429].contains(failure.status) {
                    try? FileManager.default.removeItem(at: item.file(in: store))
                } else if (try? await api.deletionConfirmed(owner: owner, requestID: item.requestID)) == true {
                    completeClosure(item, store: store)
                    return
                }
                throw error
            }
            completeClosure(item, store: store)
        } catch {
            deletionError = error.localizedDescription
        }
    }

    func logout() async {
        guard let api, !busy, !isSyncing, recorder?.isRecording != true, recorder?.isFinalizing != true else { return }
        #if LIVE_PIP || (DEBUG && LOCAL_PIP)
        pipCall.end()
        #endif
        busyReason = "Signing out…"; defer { busyReason = nil }
        do {
            // Revocation failure leaves the session intact so it can be retried.
            try await api.logout()
            try clearSession()
        } catch { message = error.localizedDescription }
    }
    private func clearSession() throws {
        #if LIVE_PIP || (DEBUG && LOCAL_PIP)
        pipCall.end()
        #endif
        playback.stop(clearCache: true)
        #if !(DEBUG && LOCAL_PIP)
        try KeychainSession.clear(server: server)
        #endif
        #if DEBUG
        syncPaused = false; pauseNextSync = false; pauseNextUpload = false
        uploadTest = DebugUploadDiagnostics()
        #endif
        recordingProgress = RecordingProgress()
        api?.token = nil; account = nil; recordings = []; message = nil; refreshWarning = nil
    }
    func reloadLocal() {
        guard let account, let store else { return }
        do {
            pendingDeletions = try store.pendingDeletions(ownerID: account.id, server: server)
            recordings = try store.recordings(ownerID: account.id, server: server)
        }
        catch { message = "Could not read saved recordings: \(error.localizedDescription)" }
    }
    func importAudio(_ url: URL, owner: String) async {
        guard account?.id == owner, let store else { return }
        guard !audioBlocked, !isSyncing else {
            message = "Wait for recording or syncing to finish, then choose the file again."
            return
        }
        busyReason = "Checking audio…"
        do {
            defer { busyReason = nil }
            let audio = try await AudioImport.read(url)
            try Task.checkCancellation()
            guard account?.id == owner else { return }
            try store.saveImport(audio, ownerID: owner, server: server)
            message = nil
            reloadLocal()
        } catch {
            message = error.localizedDescription
            return
        }
        await sync()
    }
    func startRecording() async {
        guard let account, let recorder, !busy, !callActive else { return }
        playback.beginRecording()
        busyReason = "Starting microphone…"; defer { busyReason = nil; playback.finishRecordingStartup() }
        do { try await recorder.start(ownerID: account.id, server: server); message = nil }
        catch { message = error.localizedDescription }
    }
    func pullToRefresh() async {
        // SwiftUI can cancel the gesture task as the view updates. Keep the
        // requests independent, but wait for them before ending the spinner.
        await Task { await refresh() }.value
    }
    func refresh() async {
        guard !busy, !isSyncing, recorder?.isRecording != true, recorder?.isFinalizing != true else { return }
        busyReason = "Recovering recordings…"; defer { busyReason = nil }
        await recoverClosures()
        guard account != nil else { return }
        reloadLocal()
        for item in recordings where item.phase == .recording {
            do { try await recorder?.recover(item) }
            catch { message = "An interrupted recording could not be recovered. Its file has been kept on this device." }
        }
        reloadLocal()
        do {
            busyReason = "Checking account…"
            _ = try await api?.account()
            busyReason = "Refreshing memos…"
            try await loadLibrary()
        }
        catch let error as APIError where error.status == 401 || error.status == 403 {
            do { try clearSession(); message = error.message } catch { message = error.localizedDescription }
        }
        catch { reportRefreshFailure(error) }
    }
    private func reportRefreshFailure(_ error: Error) {
        refreshWarning = "Could not refresh your library: \(error.localizedDescription) Your saved recordings are still on this iPhone. Pull to refresh to try again."
    }
    func browse(_ filter: MemoFilter, more: Bool = false) async {
        guard !browseBlocked, let owner = account?.id, let api else { return }
        do {
            try await library.load(filter: filter, more: more) { try await api.list(filter: $0, offset: $1) }
            if owner == account?.id && !library.failed {
                refreshWarning = nil
                if library.jars.isEmpty || library.timelineFailed { refreshTimeline() }
            }
        } catch {
            guard owner == account?.id else { return }
            handleAuthorization(error)
            if account != nil { reportRefreshFailure(error) }
        }
    }
    // A slow or unavailable timeline must not hold up recording, sync or the list.
    private func refreshTimeline() {
        guard let api, let owner = account?.id, let token = api.token else { return }
        Task {
            guard account?.id == owner, api.token == token else { return }
            do {
                try await library.loadTimeline { try await api.timeline() }
            } catch {
                guard account?.id == owner, api.token == token else { return }
                handleAuthorization(error)
            }
        }
    }
    private func loadLibrary() async throws {
        guard let api, let owner = account?.id else { return }
        refreshTimeline()
        let token = api.token
        let previous = Set(library.memos.filter { $0.status == "ready" }.map(\.id))
        try await library.load(filter: library.filter) { try await api.list(filter: $0, offset: $1) }
        guard account?.id == owner, api.token == token else { return }
        try await pip.reconcileLibrary(previous: previous, current: Set(library.memos.map(\.id))) { id in
            // A missing source can be outside the loaded pages or filters, not deleted.
            guard library.filter.active || library.hasMore, let uuid = UUID(uuidString: id) else { return false }
            guard self.account?.id == owner, api.token == token else { return true }
            do {
                _ = try await api.memo(id: uuid)
                return true
            } catch let error as APIError where error.status == 404 {
                return false
            }
        }
        refreshWarning = nil
    }
    private var busyOrRecording: Bool { busy || recorder?.isRecording == true || recorder?.isFinalizing == true }
    var audioBlocked: Bool { callActive || busyOrRecording }
    #if !LOCAL_UPLOAD && !LOCAL_PIP
    var hasSavedListeningSession: Bool {
        #if DEBUG && targetEnvironment(simulator)
        if OfflineAudioExport.listeningFixture, server == "https://export.invalid" {
            return account == OfflineAudioExport.account && api?.accessSuspended == true
        }
        #endif
        guard let api, api.accessSuspended, let account, account.verified,
              let saved = try? KeychainSession.load(server: server) else { return false }
        return saved.user.verified && saved.user.id == account.id &&
            !saved.token.isEmpty && saved.token == api.token
    }
    #endif
    var browseBlocked: Bool { isSyncing || busyOrRecording }
    func playbackURL(for item: LocalRecording) -> URL? {
        guard let account else { return nil }
        return store?.playbackURL(for: item, ownerID: account.id, server: server)
    }
    func play(_ id: UUID) {
        guard !audioBlocked, let account, let api else { return }
        let local = recordings.first { $0.id == id }.flatMap { playbackURL(for: $0) }
        playback.toggle(.memo(id), local: local, api: api, owner: account.id) { [weak self] error in
            self?.handleAuthorization(error)
        }
    }
    func handleAuthorization(_ error: Error) {
        if let error = error as? APIError, error.status == 401 || error.status == 403 {
            do { try clearSession(); message = "Please sign in again. Saved recordings remain on this iPhone." }
            catch { message = error.localizedDescription }
        }
    }
    func retry(_ id: UUID) async throws -> Memo {
        guard !busy, !isSyncing, let api else { throw APIError(status: 409, message: "Wait for the current sync to finish.") }
        defer { refreshTimeline() }
        busyReason = "Retrying memo…"; defer { busyReason = nil; reloadLocal() }
        if let item = recordings.first(where: { $0.id == id }), item.phase == .pending || item.phase == .uploaded {
            try await recordingProgress.track(item.id) {
                try await syncer?.sync(item, ownerID: item.ownerID, server: server)
            }
            return try await api.memo(id: id)
        }
        return try await api.confirm(id: id)
    }
    func deleteMemo(_ target: MemoDeletion) async throws {
        guard !isSyncing, !audioBlocked, let account, let store, let api,
              target.ownerID == account.id, target.server == server else {
            throw APIError(status: 409, message: "Finish recording or syncing and reopen the memo to try again.")
        }
        busyReason = "Deleting memo…"
        defer { busyReason = nil; reloadLocal() }
        playback.stop(clearCache: true)
        pip.reset()
        #if LIVE_PIP || (DEBUG && LOCAL_PIP)
        pipCall.end()
        #endif
        try await target.confirm(ownerID: account.id, server: server, store: store, api: api)
        guard self.account?.id == account.id else { return }
        library.remove(target.id)
        message = nil
    }
    private func finishDiscard(id: UUID, localSelection: LocalRecording? = nil) async throws {
        guard let api, let account, let store else { return }
        try await RecordingDiscard.run(id: id, ownerID: account.id, server: server, store: store, api: api, localSelection: localSelection)
        library.remove(id)
    }
    func discard(_ id: UUID, localSelection: LocalRecording? = nil) async throws {
        guard !busy, !isSyncing, !audioBlocked else { throw APIError(status: 409, message: "Finish recording or syncing before discarding.") }
        busyReason = "Discarding memo…"; defer { busyReason = nil; reloadLocal() }
        playback.stop(clearCache: true)
        try await finishDiscard(id: id, localSelection: localSelection)
    }
    func sync() async {
        #if DEBUG
        guard !syncPaused else { return }
        #endif
        // A save during an in-flight upload schedules another pass through the queue.
        if isSyncing { syncRequested = true; return }
        guard !busy, let account, let syncer else { return }
        reloadLocal()
        func eligible(_ item: LocalRecording) -> Bool {
            item.phase == .discarding || (processingAllowed && (item.phase == .pending || item.phase == .uploaded))
        }
        guard recordings.contains(where: { eligible($0) }) else { return }
        isSyncing = true
        defer { isSyncing = false; reloadLocal() }
        message = nil
        do {
            repeat {
                syncRequested = false
                reloadLocal()
                let pending = recordings.filter { eligible($0) }
                for item in pending {
                    guard self.account?.id == account.id else { return }
                    guard eligible(item) else { continue }
                    do {
                        try await recordingProgress.track(item.id) {
                            if item.phase == .discarding { try await finishDiscard(id: item.id) }
                            else { try await syncer.sync(item, ownerID: account.id, server: server) }
                        }
                    } catch let error as APIError where error.status == 502 && item.phase != .discarding {
                        // A processing failure belongs to this memo. A shorter
                        // recording may still fit the remaining allowance.
                        message = "Recording saved on this iPhone. " + error.message
                    }
                    reloadLocal()
                }
                try await loadLibrary()
            } while syncRequested
        } catch {
            #if DEBUG
            if error is DebugSyncPause { return }
            #endif
            handleAuthorization(error)
            message = "Your recordings remain on this device. \(error.localizedDescription)"
        }
    }
}

/// One player for the entire app. Its one-item memory cache never persists audio
/// to disk, and is keyed by server/account/memo plus the current session token.
@MainActor @Observable final class MemoPlayback: NSObject, AVAudioPlayerDelegate {
    enum Item: Equatable {
        case sample
        case memo(UUID)
        case preview(PipVoice)
        case speech(UUID, PipVoice)
    }
    private(set) var item: Item?
    var memoID: UUID? {
        if case .memo(let id) = item { return id }
        return nil
    }
    func stopPip() {
        if item != nil && item != .sample && memoID == nil { stop() }
    }
    private(set) var loading = false
    private(set) var playing = false
    private(set) var elapsed = 0.0
    private(set) var duration = 0.0
    private(set) var error: String?
    private let load = PlaybackLoad()
    private var player: AVAudioPlayer?
    private var cacheKey: String?
    private var cached: Data?
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []
    override init() {
        super.init()
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification, AVAudioSession.mediaServicesWereResetNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
                let interrupted = (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
                let unplugged = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
                if notification.name == AVAudioSession.mediaServicesWereResetNotification {
                    Task { @MainActor in self?.stop() }
                } else if interrupted || unplugged {
                    Task { @MainActor in self?.suspend() }
                }
            })
        }
    }
    func pause() {
        player?.pause()
        if let player { elapsed = player.currentTime }
        playing = false; timer?.invalidate(); timer = nil
        if player != nil { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }
    /// Backgrounding cancels pending work but keeps a loaded player's position.
    /// Resumption always requires an explicit press of Play.
    func suspend() {
        load.cancel(); loading = false
        pause()
    }
    func beginRecording() {
        load.beginRecording()
        resetPlayer()
    }
    func finishRecordingStartup() { load.finishRecordingStartup() }
    func stop(clearCache: Bool = false) {
        load.cancel()
        resetPlayer()
        if clearCache { cacheKey = nil; cached = nil }
    }
    private func resetPlayer() {
        loading = false
        pause(); player = nil; item = nil; elapsed = 0; duration = 0; error = nil
    }
    func seek(_ seconds: Double) {
        guard let player else { return }
        player.currentTime = min(max(0, seconds), duration); elapsed = player.currentTime
    }
    func toggle(_ selection: Item, local: URL? = nil, text: String? = nil, api: APIClient, owner: String, onFailure: @escaping (Error) -> Void) {
        togglePlayback(selection, local: local, text: text, api: api, owner: owner, onFailure: onFailure)
    }
    func toggleSample() {
        togglePlayback(.sample, local: nil, text: nil, api: nil, owner: nil) { _ in }
    }
    func toggleLocal(_ id: UUID, file: URL) {
        togglePlayback(.memo(id), local: file, text: nil, api: nil, owner: nil) { _ in }
    }
    private func togglePlayback(_ selection: Item, local: URL?, text: String?, api: APIClient?, owner: String?, onFailure: @escaping (Error) -> Void) {
        guard !load.blocked, !MicrophoneCoordinator.shared.pipCallActive else { return }
        if item == selection, let player {
            if playing { pause() } else { start(player) }
            return
        }
        stop(); item = selection; loading = true
        load.start { [self] in
            let audio: AVAudioPlayer
            switch selection {
            case .sample:
                guard let url = Bundle.main.url(forResource: "sample-memo", withExtension: "m4a") else {
                    throw APIError(status: 0, message: "Sample audio is unavailable.")
                }
                audio = try AVAudioPlayer(contentsOf: url)
            case .preview(let voice):
                guard let url = Bundle.main.url(forResource: voice.rawValue, withExtension: "mp3") else {
                    throw APIError(status: 0, message: "This preview is unavailable.")
                }
                audio = try AVAudioPlayer(contentsOf: url)
            case .speech(_, let voice):
                guard let api, let text else { throw PlaybackFailure.preparation }
                let data = try await api.speech(text, voice: voice)
                try Task.checkCancellation()
                audio = try AVAudioPlayer(data: data)
            case .memo(let id):
                let saved = local.flatMap { FileManager.default.fileExists(atPath: $0.path) ? $0 : nil }
                if let local = saved, !["webm", "ogg"].contains(local.pathExtension) {
                    audio = try AVAudioPlayer(contentsOf: local)
                    break
                }
                let key = api.map { "\($0.baseURL.absoluteString)|\(owner ?? "")|\(id)|\($0.token ?? "")" }
                let data: Data
                if let key, cacheKey == key, let cached { data = cached }
                else {
                    let original: Data
                    if let saved { original = try Data(contentsOf: saved) }
                    else if let api, owner != nil { original = try await api.audio(id: id) }
                    else { throw PlaybackFailure.preparation }
                    try Task.checkCancellation()
                    let conversion = Task.detached(priority: .userInitiated) { try WebMPlayback.prepare(original) }
                    data = try await withTaskCancellationHandler {
                        try await conversion.value
                    } onCancel: { conversion.cancel() }
                }
                try Task.checkCancellation()
                audio = try AVAudioPlayer(data: data)
                if let key { cacheKey = key; cached = data }
            }
            return audio
        } play: { [self] audio in
            guard audio.prepareToPlay() else { throw PlaybackFailure.preparation }
            player = audio; audio.delegate = self; duration = audio.duration; loading = false
            start(audio)
        } onFailure: { [self] error in
            loading = false; cached = nil; cacheKey = nil
            self.error = PlaybackFailure.message(for: error)
            onFailure(error)
        }
    }
    private func start(_ audio: AVAudioPlayer) {
        guard !load.blocked, !MicrophoneCoordinator.shared.pipCallActive else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .spokenAudio)
            try session.setActive(true)
            if elapsed >= duration || audio.currentTime >= audio.duration { audio.currentTime = 0; elapsed = 0 }
            guard audio.play() else { throw APIError(status: 0, message: "Audio could not start. Try again.") }
            playing = true; error = nil
            timer?.invalidate()
            timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.elapsed = self?.player?.currentTime ?? 0 }
            }
        } catch { self.error = error.localizedDescription; pause() }
    }
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        let identity = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            guard let self, let active = self.player, ObjectIdentifier(active) == identity else { return }
            self.pause()
            if flag { self.elapsed = self.duration }
            else { self.player = nil; self.error = "Audio stopped unexpectedly. Try again." }
        }
    }
    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        let identity = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            guard let self, let active = self.player, ObjectIdentifier(active) == identity else { return }
            self.pause(); self.player = nil; self.cached = nil; self.cacheKey = nil
            self.error = "Audio decoding failed. Try loading it again."
        }
    }
}
