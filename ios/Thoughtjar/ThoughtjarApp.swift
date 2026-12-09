import SwiftUI
import CoreText
import ThoughtjarCore

@main struct ThoughtjarApp: App {
    @State private var model = AppModel()
    init() {
        if let font = Bundle.main.url(forResource: "nunito-800", withExtension: "ttf") {
            CTFontManagerRegisterFontsForURL(font as CFURL, .process, nil)
        }
    }
    var body: some Scene {
        WindowGroup { ContentView(model: model).tint(JarStyle.link) }
    }
}

// Shared with the web palette in src/styles/globals.css. Semantic colors follow iOS appearance.
private enum JarStyle {
    static let amber = Color(red: 0.89, green: 0.55, blue: 0.14)
    static let glow = Color(red: 1, green: 0.89, blue: 0.48)
    static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((value >> 16) & 255) / 255,
                           green: CGFloat((value >> 8) & 255) / 255,
                           blue: CGFloat(value & 255) / 255, alpha: 1)
        })
    }
    static let page = adaptive(0xfff8ec, 0x1e1850)
    static let panel = adaptive(0xfffdf7, 0x2e2470)
    static let border = adaptive(0xf3e1c2, 0x4b4187)
    static let ink = adaptive(0x3b2a1a, 0xfff8ec)
    static let muted = adaptive(0x7a6450, 0xc8bfea)
    static let link = adaptive(0x8f5210, 0xffe27a)
    static func heading(_ size: CGFloat = 28, relativeTo style: Font.TextStyle = .title) -> Font {
        .custom("Nunito-ExtraBold", size: size, relativeTo: style)
    }
}

private extension View {
    func jarCard() -> some View {
        padding(20).frame(maxWidth: .infinity, alignment: .leading)
            .background(JarStyle.panel, in: RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).stroke(JarStyle.border, lineWidth: 1))
    }
}

// The same jar proportions and resting waveform as the web mascot, drawn natively.
private struct ThoughtJar: View {
    var body: some View {
        Canvas { context, size in
            let scale = min(size.width / 48, size.height / 63)
            context.scaleBy(x: scale, y: scale)
            func rounded(_ rect: CGRect, _ radius: CGFloat, _ color: Color) {
                context.fill(Path(roundedRect: rect, cornerRadius: radius), with: .color(color))
            }
            rounded(CGRect(x: 6.9, y: 0, width: 34.2, height: 6.8), 3, JarStyle.amber)
            rounded(CGRect(x: 8.2, y: 8.5, width: 31.6, height: 5), 1.5, JarStyle.amber)
            rounded(CGRect(x: 3, y: 12.3, width: 42, height: 50.1), 9, JarStyle.amber)
            rounded(CGRect(x: 5.7, y: 16.7, width: 36.6, height: 37.6), 4, JarStyle.page)
            for (index, height) in [3.0, 6, 10, 15, 21, 15, 10, 6, 3].enumerated() {
                rounded(CGRect(x: 23 + 3.7 * Double(index - 4), y: 35.5 - height / 2, width: 1.9, height: height), 0.95, JarStyle.amber)
            }
        }
        .accessibilityHidden(true)
    }
}

private struct JarHero: View {
    var body: some View {
        ZStack {
            Circle().fill(RadialGradient(colors: [JarStyle.glow.opacity(0.3), .clear], center: .center, startRadius: 15, endRadius: 120))
                .frame(width: 240, height: 240)
            ThoughtJar().frame(width: 112, height: 147).rotationEffect(.degrees(-6))
            Image("Firefly").resizable().scaledToFit().frame(width: 68, height: 68).offset(x: 75, y: -60)
        }
        .frame(height: 205).frame(maxWidth: .infinity).accessibilityHidden(true)
    }
}

private enum AppAppearance: String, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

struct ContentView: View {
    @Bindable var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("thoughtjar.appearance") private var appearance = AppAppearance.system
    @State private var email = ""
    @State private var password = ""
    @State private var tab = 0
    @State private var showAccount = false
    private var recording: Bool { model.recorder?.isRecording == true }
    private var accountLocked: Bool { model.busy || model.isSyncing || recording || model.recorder?.isFinalizing == true }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let message = model.message { notice(message, icon: "info.circle") }
                    if let warning = model.refreshWarning { notice(warning, icon: "arrow.clockwise") }
                    if model.account == nil { signIn } else {
                        Picker("Your space", selection: $tab) {
                            Text("Record").tag(0)
                            Text("Library").tag(1)
                        }.pickerStyle(.segmented)
                        if tab == 0 { recorderCard } else {
                            if recording {
                                Button { tab = 0 } label: {
                                    Label("Recording in progress · Return to recorder", systemImage: "record.circle")
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }.jarCard()
                            }
                            library
                        }
                        #if DEBUG
                        debugControls
                        #endif
                    }
                }.padding(20).frame(maxWidth: 680).frame(maxWidth: .infinity)
            }
            .background(JarStyle.page).foregroundStyle(JarStyle.ink)
            .navigationTitle("Thoughtjar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(JarStyle.page, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Appearance", selection: $appearance) {
                            ForEach(AppAppearance.allCases) { option in
                                Text(option.label).tag(option)
                            }
                        }
                    } label: {
                        Image(systemName: "circle.lefthalf.filled")
                    }
                    .accessibilityLabel("Appearance")
                    .accessibilityValue(appearance.label)
                }
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 9) {
                        ThoughtJar().frame(width: 22, height: 29)
                        Text("Thoughtjar").font(JarStyle.heading(23, relativeTo: .title2))
                    }.foregroundStyle(JarStyle.ink).accessibilityElement(children: .combine)
                }
                if model.account != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showAccount = true } label: { Image(systemName: "person.crop.circle") }
                            .accessibilityLabel("Account")
                    }
                }
            }
            .sheet(isPresented: $showAccount) { accountSheet }
            .overlay { if model.busy { ProgressView().padding(20).background(.regularMaterial, in: Capsule()).accessibilityLabel("Working") } }
            .refreshable { await model.refresh() }
            .task { await model.refresh(); await model.sync() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await model.refresh(); await model.sync() } }
                else { model.playback.stop() }
            }
        }
        .preferredColorScheme(appearance.colorScheme)
    }

    private var signIn: some View {
        VStack(spacing: 24) {
            VStack(spacing: 8) {
                JarHero()
                Text("A little space for\nevery thought.").font(JarStyle.heading(32)).multilineTextAlignment(.center)
                Text("Catch it in your voice. Come back to a clearer mind.")
                    .foregroundStyle(JarStyle.muted).multilineTextAlignment(.center)
            }
            VStack(alignment: .leading, spacing: 16) {
                Text("Welcome back").font(JarStyle.heading(22, relativeTo: .title2))
                VStack(alignment: .leading, spacing: 8) {
                    Text("Email").font(.subheadline.weight(.semibold))
                    TextField("you@example.com", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(14).background(JarStyle.page, in: RoundedRectangle(cornerRadius: 12))
                    Text("Password").font(.subheadline.weight(.semibold))
                    SecureField("Password", text: $password).textContentType(.password)
                        .padding(14).background(JarStyle.page, in: RoundedRectangle(cornerRadius: 12))
                }
                Button { Task { await model.login(email: email, password: password); password = "" } } label: {
                    Text("Sign in").font(.headline).foregroundStyle(JarStyle.page).frame(maxWidth: .infinity).padding(.vertical, 10)
                }.buttonStyle(.borderedProminent)
                    .disabled(model.busy || model.api == nil || email.isEmpty || password.isEmpty)
                Link("Create an account or reset your password", destination: URL(string: "https://thoughtjar.app/login")!)
                    .font(.subheadline).frame(minHeight: 44)
            }.jarCard()
        }
    }

    private var recorderCard: some View {
        VStack(spacing: 22) {
            VStack(spacing: 6) {
                Text(recording ? "A thought in the making" : "What’s on your mind?").font(JarStyle.heading()).multilineTextAlignment(.center)
                Text(recording ? "Keep going. This moment is yours." : "Big ideas. Small moments. All welcome here.")
                    .foregroundStyle(JarStyle.muted).multilineTextAlignment(.center)
            }
            JarHero()
            if recording, let recorder = model.recorder {
                VStack(spacing: 10) {
                    Label("Recording", systemImage: "record.circle.fill").font(.subheadline.weight(.semibold))
                    if let started = recorder.startedAt {
                        Text(started, style: .timer).font(.system(size: 44, weight: .medium, design: .rounded)).monospacedDigit()
                    }
                    Label(recorder.activeMicrophone ?? "Checking input…", systemImage: "mic.fill")
                        .font(.caption).foregroundStyle(JarStyle.muted)
                        .accessibilityLabel("Microphone: \(recorder.activeMicrophone ?? "Checking input")")
                }
            }
            Button {
                if recording { model.recorder?.stop() } else { Task { await model.startRecording() } }
            } label: {
                VStack(spacing: 12) {
                    Image(systemName: recording ? "stop.fill" : "mic.fill")
                        .font(.system(size: 28, weight: .semibold))
                        .foregroundStyle(Color(red: 0.23, green: 0.16, blue: 0.10))
                        .frame(width: 84, height: 84).background(JarStyle.amber, in: Circle())
                        .overlay(Circle().stroke(JarStyle.amber.opacity(0.2), lineWidth: 10))
                    Text(recording ? "Stop and save" : model.recorder?.isFinalizing == true ? "Saving…" : "Record a thought")
                        .font(.headline).foregroundStyle(JarStyle.ink)
                }.frame(maxWidth: .infinity).padding(.vertical, 6)
            }.buttonStyle(.plain)
                .disabled(!recording && (model.busy || model.recorder?.isFinalizing == true))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(recording ? "Stop and save" : model.recorder?.isFinalizing == true ? "Saving" : "Record a thought")
            Text("Up to 15 minutes · Saved on your iPhone first")
                .font(.caption).foregroundStyle(JarStyle.muted).multilineTextAlignment(.center)
            if !recording {
                Text("Using a headset? Connect it before you record.")
                    .font(.caption).foregroundStyle(JarStyle.muted).multilineTextAlignment(.center)
            }
            if model.isSyncing {
                notice("Saved on iPhone · Syncing…\nYou can record another thought while syncing finishes.", icon: "arrow.triangle.2.circlepath")
            }
            Button { tab = 1 } label: {
                Label("Visit your library", systemImage: "books.vertical").frame(minHeight: 44)
            }
        }.padding(.vertical, 12).frame(maxWidth: .infinity)
    }

    private var library: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Your collected thoughts").font(JarStyle.heading())
                Text("A little less to carry. A little more to keep.").foregroundStyle(JarStyle.muted)
            }
            if !model.recordings.isEmpty {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 18) {
                        ForEach(model.recordings) { item in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(item.createdAt, format: .dateTime.year().month(.abbreviated).day().hour().minute().second()).font(.subheadline.weight(.semibold))
                                Text(item.id == model.syncingRecordingID ? "Saved on iPhone · Syncing…" : localStatus(item.phase))
                                    .font(.caption).foregroundStyle(JarStyle.muted)
                                if item.phase != .recording && item.phase != .discarding, let file = model.store?.audioURL(item.id) {
                                    PlaybackControls(id: item.id, model: model)
                                    ShareLink(item: file) { Label("Export audio", systemImage: "square.and.arrow.up").font(.subheadline).frame(minHeight: 44) }
                                }
                            }
                            Divider()
                        }
                    }.padding(.top, 16)
                } label: {
                    Label("On this iPhone (\(model.recordings.count))", systemImage: "iphone")
                        .font(.headline).foregroundStyle(JarStyle.ink)
                }.jarCard()
                Button { Task { await model.sync() } } label: {
                    Label(model.isSyncing ? "Syncing saved recordings…" : "Sync saved recordings", systemImage: "arrow.triangle.2.circlepath").frame(minHeight: 44)
                }.disabled(accountLocked)
            }
            if model.memos.isEmpty {
                VStack(spacing: 12) {
                    Image("Firefly").resizable().scaledToFit().frame(width: 64, height: 64).accessibilityHidden(true)
                    Text("Every thought starts somewhere.").font(JarStyle.heading(22, relativeTo: .title2))
                    Text("Your synced thoughts will appear here, with a summary and transcript.").foregroundStyle(JarStyle.muted)
                    Button("Catch your first thought") { tab = 0 }.frame(minHeight: 44)
                }.multilineTextAlignment(.center).frame(maxWidth: .infinity).jarCard()
            }
            ForEach(model.memos) { memo in
                NavigationLink { MemoView(memo: memo, model: model) } label: {
                    VStack(alignment: .leading, spacing: 12) {
                        MemoMetadata(memo: memo)
                        HStack(alignment: .top) {
                            Text(memo.title ?? "Untitled thought").font(JarStyle.heading(22, relativeTo: .title2)).foregroundStyle(JarStyle.ink)
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(JarStyle.link).padding(.top, 7)
                        }
                        Text(memo.summary ?? memo.status.capitalized).font(.subheadline).foregroundStyle(JarStyle.muted).lineLimit(3)
                    }.jarCard().contentShape(RoundedRectangle(cornerRadius: 24))
                }.buttonStyle(.plain)
            }
            if model.hasMore { Text("Showing your 50 most recent memos. Your full library is available on the web.").font(.caption).foregroundStyle(JarStyle.muted) }
        }
    }

    private var accountSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("Your space").font(JarStyle.heading())
                    Label(model.account?.email ?? "", systemImage: "person.crop.circle").textSelection(.enabled)
                    Text("Your saved audio stays on this iPhone, associated with your account.").foregroundStyle(JarStyle.muted)
                    Button("Sign out everywhere", role: .destructive) {
                        Task { await model.logout(); if model.account == nil { showAccount = false; tab = 0 } }
                    }.disabled(accountLocked).frame(minHeight: 44)
                    if accountLocked { Text("Finish recording, saving, or syncing before signing out.").font(.caption).foregroundStyle(JarStyle.muted) }
                    if let message = model.message { notice(message, icon: "info.circle") }
                }.jarCard().padding(20)
            }.background(JarStyle.page).foregroundStyle(JarStyle.ink)
                .navigationTitle("Account").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showAccount = false } } }
        }
    }

    private func notice(_ text: String, icon: String) -> some View {
        Label(text, systemImage: icon).font(.subheadline).foregroundStyle(JarStyle.muted).jarCard()
            .accessibilityLabel("Status: \(text)")
    }
    private func localStatus(_ phase: LocalRecording.Phase) -> String {
        switch phase {
        case .recording: "Interrupted recording — recovery pending"
        case .discarding: "Discard pending · Retry sync to finish"
        case .pending: "Saved on device · waiting to upload"
        case .uploaded: "Audio uploaded · processing pending"
        case .synced: "Synced · local copy retained"
        }
    }
    #if DEBUG
    private var debugControls: some View {
        DisclosureGroup("Sync testing · Debug build") {
            VStack(alignment: .leading, spacing: 14) {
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
        }.jarCard()
    }
    #endif
}

private struct MemoMetadata: View {
    let memo: Memo
    private var date: Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: memo.createdAt) ?? ISO8601DateFormatter().date(from: memo.createdAt)
    }
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack { dateLabel; Spacer(); duration }
            VStack(alignment: .leading, spacing: 6) { dateLabel; duration }
        }.font(.caption).foregroundStyle(JarStyle.muted)
    }
    @ViewBuilder private var dateLabel: some View {
        if let date { Text(date, format: .dateTime.month(.abbreviated).day().year()) }
        else { Text("Saved thought") }
    }
    private var duration: some View {
        Label("\(max(0, memo.durationMs) / 60_000):\(String(format: "%02d", max(0, memo.durationMs) / 1000 % 60))", systemImage: "waveform")
            .monospacedDigit()
    }
}

struct PlaybackControls: View {
    let id: UUID
    let model: AppModel
    private var selected: Bool { model.playback.memoID == id }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { model.play(id) } label: {
                Label(selected && model.playback.loading ? "Loading audio…" : selected && model.playback.playing ? "Pause" : "Play audio",
                      systemImage: selected && model.playback.playing ? "pause.fill" : "play.fill").frame(minHeight: 44)
            }.disabled(model.audioBlocked || (selected && model.playback.loading))
            if model.audioBlocked { Text("Playback is available after recording and saving finish.").font(.caption) }
            if selected {
                if model.playback.duration > 0 {
                    Slider(value: Binding(get: { model.playback.elapsed }, set: { model.playback.seek($0) }), in: 0...max(1, model.playback.duration))
                        .accessibilityLabel("Audio position")
                    Text("\(clock(model.playback.elapsed)) / \(clock(model.playback.duration))").font(.caption.monospacedDigit())
                }
                if let error = model.playback.error {
                    Text(error).font(.caption)
                    Button("Retry audio") { model.playback.stop(clearCache: true); model.play(id) }.disabled(model.audioBlocked)
                }
            }
        }
    }
    private func clock(_ value: Double) -> String {
        let seconds = Int(max(0, value.isFinite ? value : 0))
        return "\(seconds / 60):\(String(format: "%02d", seconds % 60))"
    }
}

struct MemoView: View {
    @State var memo: Memo
    let model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var working = false
    @State private var confirmingDiscard = false
    @State private var quoteRequest = 0
    @State private var refreshID = UUID()
    var body: some View {
        Group {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    MemoMetadata(memo: memo)
                    Text(memo.title ?? "Your thought").font(JarStyle.heading(32)).textSelection(.enabled)
                    if let id = UUID(uuidString: memo.id) { PlaybackControls(id: id, model: model).jarCard() }
                    if let error { Label(error, systemImage: "info.circle").font(.subheadline).foregroundStyle(JarStyle.muted).jarCard() }
                    if memo.isUnfinished {
                        VStack(alignment: .leading, spacing: 12) {
                            Label(memo.status == "processing" ? "Your thought is taking shape…" : memo.status == "error" ? "Processing needs attention" : "Audio upload unfinished", systemImage: "waveform")
                            if let message = memo.error { Text(message).font(.subheadline) }
                            if memo.canRetry {
                                Button("Retry processing") { Task { await retry() } }.disabled(working || model.busy || model.isSyncing)
                            }
                            if memo.canDiscard {
                                Button("Discard unfinished thought", role: .destructive) { confirmingDiscard = true }
                                    .disabled(working || model.busy || model.isSyncing || model.audioBlocked)
                            }
                            if working { ProgressView() }
                        }.jarCard()
                    }
                    if let summary = memo.summary {
                        VStack(alignment: .leading, spacing: 14) {
                            Label("The essence", systemImage: "sparkles").font(JarStyle.heading(22, relativeTo: .title2))
                            Text(summary).lineSpacing(5).textSelection(.enabled)
                        }.jarCard()
                    }
                    if let quote = memo.pullQuote, !quote.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("“\(quote)”").font(.title3).textSelection(.enabled)
                            if memo.quoteRange != nil {
                                Button("Find in transcript") { quoteRequest += 1 }
                            }
                        }.jarCard()
                    }
                    if !(memo.tags ?? []).isEmpty || memo.mood != nil || memo.energy != nil {
                        VStack(alignment: .leading, spacing: 8) {
                            if let tags = memo.tags, !tags.isEmpty { Text(tags.map { "#" + $0 }.joined(separator: "  ")) }
                            if let mood = memo.mood { Text("Mood · \(mood)") }
                            if let energy = memo.energy { Text("Energy · \(energy)") }
                        }.font(.subheadline).textSelection(.enabled).jarCard()
                    }
                    VStack(alignment: .leading, spacing: 14) {
                        Label("In your words", systemImage: "text.alignleft").font(JarStyle.heading(22, relativeTo: .title2))
                        if let transcript = memo.transcript {
                            TranscriptText(text: transcript,
                                           quoteRange: memo.quoteRange.map { NSRange($0, in: transcript) },
                                           quoteRequest: quoteRequest)
                        } else {
                            Text("Your thought is still taking shape. Pull to refresh for its transcript.").lineSpacing(6)
                        }
                    }.jarCard()
                }.padding(20).frame(maxWidth: 680).frame(maxWidth: .infinity)
            }
        }
        .background(JarStyle.page).foregroundStyle(JarStyle.ink)
        .navigationTitle("Your thought").navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(JarStyle.page, for: .navigationBar)
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            await refresh()
            while !Task.isCancelled && memo.isUnfinished && model.account != nil {
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
                guard !Task.isCancelled else { return }
                await refresh()
            }
        }
        .refreshable { await refresh() }
        .onDisappear { refreshID = UUID(); model.playback.stop() }
        .onChange(of: model.account?.id) { _, _ in dismiss() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { model.playback.stop() } }
        .confirmationDialog("Discard this unfinished thought and its local audio?", isPresented: $confirmingDiscard, titleVisibility: .visible) {
            Button("Discard thought", role: .destructive) { Task { await discard() } }
            Button("Cancel", role: .cancel) { }
        }
    }
    private func refresh() async {
        guard !working, let owner = model.account?.id, let id = UUID(uuidString: memo.id), let api = model.api else { return }
        let requestID = UUID(); refreshID = requestID
        do {
            let updated = try await api.memo(id: id)
            guard !Task.isCancelled, model.account?.id == owner, refreshID == requestID else { return }
            memo = updated; error = nil
        } catch {
            guard !Task.isCancelled, refreshID == requestID else { return }
            model.handleAuthorization(error); self.error = error.localizedDescription
        }
    }
    private func retry() async {
        guard let id = UUID(uuidString: memo.id) else { return }
        refreshID = UUID()
        working = true; defer { working = false }
        do { memo = try await model.retry(id); error = nil }
        catch { model.handleAuthorization(error); self.error = error.localizedDescription }
    }
    private func discard() async {
        guard let id = UUID(uuidString: memo.id) else { return }
        refreshID = UUID()
        working = true; defer { working = false }
        do { try await model.discard(id); dismiss() }
        catch { model.handleAuthorization(error); self.error = error.localizedDescription }
    }
}


/// A single selectable text layout preserves line spacing and wrapping across
/// quote boundaries. TextKit supplies the actual glyph location for navigation.
private struct TranscriptText: UIViewRepresentable {
    let text: String
    let quoteRange: NSRange?
    let quoteRequest: Int
    @ScaledMetric(relativeTo: .body) private var fontSize = 17.0

    final class Coordinator {
        var lastQuoteRequest = 0
    }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> UITextView {
        let view = UITextView(usingTextLayoutManager: false)
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return view
    }
    func updateUIView(_ view: UITextView, context: Context) {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 6
        let content = NSMutableAttributedString(string: text, attributes: [
            .font: UIFont.systemFont(ofSize: fontSize),
            .foregroundColor: UIColor(JarStyle.ink),
            .paragraphStyle: paragraph,
        ])
        if quoteRequest > 0, let quoteRange {
            content.addAttribute(.backgroundColor, value: UIColor.systemYellow.withAlphaComponent(0.3), range: quoteRange)
        }
        if !view.attributedText.isEqual(to: content) { view.attributedText = content }
        guard quoteRequest != context.coordinator.lastQuoteRequest else { return }
        context.coordinator.lastQuoteRequest = quoteRequest
        guard let quoteRange, quoteRange.length > 0 else { return }
        // Wait for SwiftUI to apply the measured height before moving its scroll
        // view. Scroll to the first quoted line even for multi-screen passages.
        DispatchQueue.main.async { [weak view] in
            guard let view, view.window != nil else { return }
            var ancestor = view.superview
            while let candidate = ancestor, !(candidate is UIScrollView) { ancestor = candidate.superview }
            guard let scroll = ancestor as? UIScrollView else { return }
            scroll.layoutIfNeeded()
            view.layoutManager.ensureLayout(for: view.textContainer)
            let glyphs = view.layoutManager.glyphRange(forCharacterRange: NSRange(location: quoteRange.location, length: 1), actualCharacterRange: nil)
            let line = view.layoutManager.boundingRect(forGlyphRange: glyphs, in: view.textContainer)
            let target = view.convert(line, to: scroll).insetBy(dx: 0, dy: -24)
            scroll.scrollRectToVisible(target, animated: true)
        }
    }
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0 else { return nil }
        return uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    }
}
