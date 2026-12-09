import SwiftUI
import ThoughtjarCore

@main struct ThoughtjarApp: App {
    @State private var model = AppModel()
    var body: some Scene {
        WindowGroup { ContentView(model: model).tint(Color(red: 0.24, green: 0.38, blue: 0.28)) }
    }
}
struct ContentView: View {
    @Bindable var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var email = ""
    @State private var password = ""
    var body: some View {
        NavigationStack {
            List {
                if let message = model.message {
                    Section { Text(message).foregroundStyle(.secondary).accessibilityLabel("Status: \(message)") }
                }
                if let warning = model.refreshWarning {
                    Section { Text(warning).foregroundStyle(.secondary).accessibilityLabel("Library status: \(warning)") }
                }
                if model.account == nil {
                    Section("Your thoughts, all together") {
                        TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("Password", text: $password).textContentType(.password)
                        Button("Sign in") { Task { await model.login(email: email, password: password); password = "" } }
                            .disabled(model.busy || model.api == nil || email.isEmpty || password.isEmpty)
                        Link("Create an account or reset your password", destination: URL(string: "https://thoughtjar.app/login")!)
                    }
                } else {
                    Section {
                        Label("Make room for a thought", systemImage: "sparkles").font(.title2).fontWeight(.semibold)
                        Text("Record now. Your audio stays on this device until you can sync.").foregroundStyle(.secondary)
                        if let recorder = model.recorder, recorder.isRecording {
                            if let started = recorder.startedAt { Text(started, style: .timer).monospacedDigit().font(.largeTitle) }
                            Label("Microphone: \(recorder.activeMicrophone ?? "Checking input…")", systemImage: "mic.fill")
                                .font(.subheadline)
                                .accessibilityLabel("Microphone: \(recorder.activeMicrophone ?? "Checking input")")
                            Button("Stop and save", systemImage: "stop.circle.fill", role: .destructive) { recorder.stop() }
                        } else {
                            Button(model.recorder?.isFinalizing == true ? "Saving…" : "Record a thought", systemImage: "mic.circle.fill") { Task { await model.startRecording() } }
                                .disabled(model.busy || model.recorder?.isFinalizing == true)
                        }
                        if model.recorder?.isRecording != true {
                            Text("Connect your headset before recording. The active microphone appears when recording starts.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if model.isSyncing {
                            Label("Saved on iPhone · Syncing…", systemImage: "arrow.triangle.2.circlepath")
                                .font(.subheadline).foregroundStyle(.secondary)
                            Text("You can record another thought while syncing finishes.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Text("Up to 15 minutes per recording").font(.caption).foregroundStyle(.secondary)
                    }
                    if !model.recordings.isEmpty {
                        Section("On this iPhone") {
                            ForEach(model.recordings) { item in
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(item.createdAt, format: .dateTime.year().month(.abbreviated).day().hour().minute().second())
                                    Text(item.id == model.syncingRecordingID ? "Saved on iPhone · Syncing…" : localStatus(item.phase)).font(.caption).foregroundStyle(.secondary)
                                    if item.phase != .recording, let file = model.store?.audioURL(item.id) {
                                        ShareLink("Export audio", item: file)
                                    }
                                }
                            }
                            Button("Sync saved recordings", systemImage: "arrow.triangle.2.circlepath") { Task { await model.sync() } }
                                .disabled(model.busy || model.isSyncing || model.recorder?.isRecording == true || model.recorder?.isFinalizing == true)
                        }
                    }
                    #if DEBUG
                    Section("Sync testing · Debug build") {
                        if let progress = model.uploadPauseProgress {
                            Text(progress)
                            Text("Turn on Airplane Mode with Wi-Fi off, then resume. Wait for a network error before reconnecting.")
                                .font(.caption).foregroundStyle(.secondary)
                            Button("Resume upload") { model.resumeUpload() }
                            Button("Cancel test upload", role: .destructive) { model.cancelPausedUpload() }
                        } else if model.syncPaused {
                            Text("Paused after upload. Audio is saved; transcript processing has not started.")
                            Text("Turn on Airplane Mode and turn Wi-Fi off, then resume to test recovery.")
                                .font(.caption).foregroundStyle(.secondary)
                            Button("Resume sync") { Task { await model.resumeSync() } }
                                .disabled(model.busy || model.isSyncing)
                        } else {
                            Toggle("Pause next upload partway through", isOn: $model.pauseNextUpload)
                                .disabled(model.isSyncing || model.pauseNextSync)
                            Toggle("Pause next sync after upload", isOn: $model.pauseNextSync)
                                .disabled(model.isSyncing || model.pauseNextUpload)
                            Text("Pauses once before transcript processing. Normal sync resumes after the test.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    #endif
                    Section("Your library") {
                        if model.memos.isEmpty { Text("Your synced thoughts will appear here.").foregroundStyle(.secondary) }
                        ForEach(model.memos) { memo in
                            NavigationLink { MemoView(memo: memo, api: model.api) } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(memo.title ?? "Untitled thought")
                                    Text(memo.summary ?? memo.status.capitalized).lineLimit(2).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                        if model.hasMore { Text("Showing your 50 most recent memos. Your full library is available on the web.").font(.caption) }
                    }
                    Section {
                        Text(model.account?.email ?? "").foregroundStyle(.secondary)
                        Button("Sign out everywhere", role: .destructive) { Task { await model.logout() } }
                            .disabled(model.busy || model.isSyncing || model.recorder?.isRecording == true || model.recorder?.isFinalizing == true)
                    }
                }
            }
            .navigationTitle("Thoughtjar")
            .overlay { if model.busy { ProgressView().padding().background(.regularMaterial, in: Capsule()) } }
            .refreshable { await model.refresh() }
            .task { await model.refresh(); await model.sync() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await model.refresh(); await model.sync() } }
            }
        }
    }
    private func localStatus(_ phase: LocalRecording.Phase) -> String {
        switch phase {
        case .recording: "Interrupted recording — recovery pending"
        case .pending: "Saved on device · waiting to upload"
        case .uploaded: "Audio uploaded · processing pending"
        case .synced: "Synced · local copy retained"
        }
    }
}
struct MemoView: View {
    @State var memo: Memo
    let api: APIClient?
    @State private var error: String?
    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(.secondary) }
            if let summary = memo.summary { Section("Summary") { Text(summary).textSelection(.enabled) } }
            Section("Transcript") { Text(memo.transcript ?? "Pull to refresh while your thought is processing.").textSelection(.enabled) }
            if let message = memo.error { Text(message) }
        }
        .navigationTitle(memo.title ?? "Your thought")
        .task { await refresh() }
        .refreshable { await refresh() }
    }
    private func refresh() async {
        guard let id = UUID(uuidString: memo.id), let api else { return }
        do { memo = try await api.memo(id: id); error = nil } catch { self.error = error.localizedDescription }
    }
}
