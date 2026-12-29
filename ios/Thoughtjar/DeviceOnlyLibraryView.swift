#if !LOCAL_UPLOAD && !LOCAL_PIP
import SwiftUI
import Foundation
import Observation
import LocalAuthentication
import ThoughtjarCore

@MainActor @Observable private final class DeviceOnlyLibrary {
    let privateRecordings: DeviceOnlyRecordings
    var store: RecordingStore { privateRecordings.store }
    let recorder: Recorder
    var recordings: [LocalRecording] = []
    var error: String?

    init() throws {
        let base = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        #if DEBUG && targetEnvironment(simulator)
        let fixture = ProcessInfo.processInfo.arguments.contains("-uiTestTeenAge")
        let root = base.appendingPathComponent(fixture ? "PrivateDeviceRecordingsUITest" : "PrivateDeviceRecordings", isDirectory: true)
        if fixture && ProcessInfo.processInfo.arguments.contains("-uiTestResetPrivateLibrary") && FileManager.default.fileExists(atPath: root.path) {
            try FileManager.default.removeItem(at: root)
        }
        #else
        let root = base.appendingPathComponent("PrivateDeviceRecordings", isDirectory: true)
        #endif
        privateRecordings = try DeviceOnlyRecordings(root: root)
        recorder = Recorder(store: privateRecordings.store)
        #if DEBUG && targetEnvironment(simulator)
        // A bundled sample lets the test exercise re-open and playback with no
        // personal recordings, account, microphone permission or network.
        if fixture && ProcessInfo.processInfo.arguments.contains("-uiTestResetPrivateLibrary") {
            if try privateRecordings.recordings().isEmpty {
            var item = LocalRecording(ownerID: DeviceOnlyRecordings.owner, server: DeviceOnlyRecordings.origin)
            item.phase = .pending
            if let audio = Bundle.main.url(forResource: "sample-memo", withExtension: "m4a") {
                try FileManager.default.copyItem(at: audio, to: store.audioURL(item)); try store.save(item)
            }
            }
        }
        #endif
        recorder.onSaved = { [weak self] in self?.reload() }
        recorder.onError = { [weak self] in self?.error = $0; self?.reload() }
        reload()
    }
    func reload() {
        do { recordings = try privateRecordings.recordings() }
        catch { self.error = "Could not open private recordings. Try again." }
    }
    func recover() async {
        for item in recordings where item.phase == .recording && !recorder.isRecording && !recorder.isFinalizing {
            do { try await recorder.recover(item) }
            catch { self.error = "A recording is still saved on this iPhone but needs recovery." }
        }
        reload()
    }
    func start() async {
        do { try await recorder.start(ownerID: DeviceOnlyRecordings.owner, server: DeviceOnlyRecordings.origin) }
        catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
    func playbackURL(_ item: LocalRecording) -> URL? {
        privateRecordings.playbackURL(item)
    }
    func delete(_ item: LocalRecording) {
        guard !recorder.isRecording, !recorder.isFinalizing else { return }
        do { try privateRecordings.delete(item); reload() }
        catch { self.error = "Could not delete this recording. Try again." }
    }
}

struct DeviceOnlyLibraryView: View {
    let model: AppModel
    let lock: () -> Void
    var allowRecording = true
    @Environment(\.scenePhase) private var scenePhase
    @State private var library: DeviceOnlyLibrary?
    @State private var loadError: String?
    @State private var deleteSelection: LocalRecording?
    @State private var starting: Task<Void, Never>?
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Private recordings") .font(JarStyle.heading())
                    Text("Saved only on this iPhone, not in your online account. Anyone who can unlock this device can open them. No upload, AI, public sharing or purchase. These recordings are not backed up by this app.")
                    if let library {
                        if allowRecording {
                        Button(library.recorder.isRecording ? "Stop recording" : library.recorder.isFinalizing ? "Saving…" : "Record a thought") {
                            if library.recorder.isRecording { library.recorder.stop() }
                            else {
                                model.playback.stop(clearCache: true)
                                starting = Task { await library.start(); starting = nil }
                            }
                        }.buttonStyle(JarActionStyle(primary: true)).disabled(library.recorder.isFinalizing || starting != nil)
                        } else { Text("New recordings aren’t available for this age range. Existing private recordings can be played or deleted.") }
                        if let error = library.error { Text(error).foregroundStyle(.secondary) }
                        if library.recordings.isEmpty { Text("No private recordings yet.") }
                        ForEach(library.recordings) { item in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(item.createdAt, format: .dateTime.year().month(.abbreviated).day().hour().minute()).font(.headline)
                                if library.playbackURL(item) != nil {
                                    PlaybackControls(id: item.id, model: model, durationMs: item.durationMs) {
                                        guard scenePhase == .active, !library.recorder.isRecording, !library.recorder.isFinalizing, let file = library.playbackURL(item) else { return }
                                        model.playback.toggleLocal(item.id, file: file)
                                    }.disabled(library.recorder.isRecording || library.recorder.isFinalizing)
                                } else { Text("Recording is not ready for playback.") }
                                Button("Delete private recording", role: .destructive) { deleteSelection = item }
                                    .disabled(library.recorder.isRecording || library.recorder.isFinalizing)
                            }
                            Divider()
                        }
                    } else if let loadError { Text(loadError) }
                    else { ProgressView("Opening private recordings…") }
                }.padding()
            }.background(JarStyle.page).navigationTitle("On this iPhone")
                .toolbar { Button("Lock", action: lock) }
        }
        .font(JarStyle.body()).tint(JarStyle.link)
        .opacity(scenePhase == .active ? 1 : 0).accessibilityHidden(scenePhase != .active)
        .task {
            do { let opened = try DeviceOnlyLibrary(); library = opened; await opened.recover() }
            catch { loadError = "Could not open private recordings. Lock and try again." }
        }
        .onDisappear { starting?.cancel(); library?.recorder.stop(); model.playback.stop(clearCache: true) }
        .confirmationDialog("Delete this private recording?", isPresented: Binding(get: { deleteSelection != nil }, set: { if !$0 { deleteSelection = nil } })) {
            Button("Delete recording", role: .destructive) {
                if let item = deleteSelection { model.playback.stop(clearCache: true); library?.delete(item) }
                deleteSelection = nil
            }
            Button("Cancel", role: .cancel) { deleteSelection = nil }
        }
    }
}
// Full-access users may revisit their old private library without syncing it.
struct DeviceOnlyUnlockView: View {
    let model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State private var gate = LocalListeningAccess()
    var body: some View {
        Group {
        if gate.isUnlocked(for: model.audioSessionID) {
            DeviceOnlyLibraryView(model: model, lock: { gate.lock() })
        } else {
            VStack(spacing: 16) {
                Text("Private recordings on this iPhone").font(JarStyle.heading())
                Text("Separate from your online account. Unlock to listen, record or delete.")
                Button("Unlock private recordings") {
                    let identity = model.audioSessionID
                    Task {
                        await gate.unlock(session: identity) { context in
                            try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock private recordings on this iPhone.")
                        }
                        if scenePhase == .background || identity != model.audioSessionID { gate.lock() }
                    }
                }.buttonStyle(JarActionStyle(primary: true)).disabled(gate.authenticating)
                if gate.failed { Text("Could not unlock. Try again.") }
                Button("Done") { dismiss() }.buttonStyle(JarActionStyle(primary: false))
            }.padding(24)
        }
        }
        .onChange(of: scenePhase) { _, phase in if phase == .background { gate.lock() } }
        .onChange(of: model.audioSessionID) { gate.lock() }
        .onDisappear { gate.lock() }
    }
}
#endif
