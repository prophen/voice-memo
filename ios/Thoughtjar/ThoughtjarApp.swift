import SwiftUI
import CoreText
import UniformTypeIdentifiers
import ThoughtjarCore

@main struct ThoughtjarApp: App {
    @State private var model = AppModel()
    init() {
        for name in ["nunito-800", "inter-regular"] {
            if let font = Bundle.main.url(forResource: name, withExtension: "ttf") {
                CTFontManagerRegisterFontsForURL(font as CFURL, .process, nil)
            }
        }
    }
    var body: some Scene {
        WindowGroup {
            #if DEBUG && !LOCAL_UPLOAD
            if ProcessInfo.processInfo.arguments.contains("-simulatePipCall") {
                SimulatedPipCall().tint(JarStyle.link).font(JarStyle.body())
            } else {
                root
            }
            #else
            root
            #endif
        }
    }

    @ViewBuilder private var root: some View {
        #if DEBUG && targetEnvironment(simulator) && !LOCAL_UPLOAD && !LOCAL_PIP
        if OfflineAudioExport.enabled {
            if OfflineAudioExport.tone?.isEmpty == false {
                NavigationStack { MemoView(memo: OfflineAudioExport.memo, model: model) }
                    .tint(JarStyle.link).font(JarStyle.body())
            } else {
                Text("Missing offline export tone. Set THOUGHTJAR_EXPORT_WEBM before launch.")
            }
        } else {
            content
        }
        #else
        content
        #endif
    }

    @ViewBuilder private var content: some View {
        #if !LOCAL_UPLOAD && !LOCAL_PIP
        if #available(iOS 26.2, *) {
            AppleAgeAccessView(model: model) { mainContent }
        } else {
            AgeAccessView(model: model, check: { .unsupported }) { mainContent }
        }
        #else
        mainContent
        #endif
    }

    private var mainContent: some View {
        ContentView(model: model).tint(JarStyle.link).font(JarStyle.body())
            #if !LOCAL_UPLOAD && !LOCAL_PIP
            .task(id: model.account?.id) { await model.plusStore.listen(model: model) }
            .task(id: model.account?.id) { await model.plusStore.refresh(model: model) }
            #endif
    }
}

// The same jar proportions and resting waveform as the web mascot, drawn natively.
private struct ThoughtJar: View {
    var jar: WeeklyJar?
    var recorder: Recorder?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let bars = RecordingFeedback.jarBars(
            recording: recorder?.isRecording == true ? recorder?.feedback : nil,
            hasMemos: jar != nil, reduceMotion: reduceMotion
        )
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
            if let bars {
                for (index, height) in bars.enumerated() {
                    rounded(CGRect(x: 23 + 3.7 * Double(index - 4), y: 35.5 - height / 2, width: 1.9, height: height), 0.95, JarStyle.amber)
                }
            } else if let jar {
                for fly in jar.fireflies {
                    let x = 10 + fly.x * 28
                    let y = 21 + fly.y * 29
                    let dot = CGRect(x: x - 1.7, y: y - 1.7, width: 3.4, height: 3.4)
                    let halo = Path(ellipseIn: dot.insetBy(dx: -1.6, dy: -1.6))
                    context.fill(halo, with: .color(JarStyle.glow.opacity(0.45 * fly.glow)))
                    context.fill(Path(ellipseIn: dot), with: .color(JarStyle.amber.opacity(fly.glow)))
                    if fly.unfinished {
                        context.stroke(halo, with: .color(JarStyle.ink), lineWidth: 0.9)
                    }
                }
            }
        }
        .accessibilityHidden(true)
    }
}

private struct RecordingMeter: View {
    let recorder: Recorder

    var body: some View {
        let feedback = recorder.feedback
        VStack(alignment: .leading, spacing: 8) {
            ProgressView(value: feedback.level) {
                Text("Microphone level").font(.caption)
            }
            .tint(JarStyle.link)
            .accessibilityValue(feedback.level.formatted(.percent.precision(.fractionLength(0))))
            if let seconds = feedback.finalSeconds {
                Label("Auto-save in \(seconds / 60):\(seconds % 60, specifier: "%02d")", systemImage: "timer")
                    .monospacedDigit()
            }
            if feedback.isQuiet {
                Label("Very little sound. Move closer to the microphone or check that it isn’t muted.", systemImage: "exclamationmark.triangle")
            }
        }
        .font(.subheadline)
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
    @State private var showPassword = false
    @FocusState private var emailFocused: Bool
    @State private var passwordFocused = false
    @State private var signInError = ""
    @State private var showingSignInError = false
    @State private var signedOutForm: SignedOutForm?
    @State private var showAccount = false
    #if !LOCAL_UPLOAD && !LOCAL_PIP
    @State private var showDeviceOnly = false
    #endif
    @State private var deletionPassword = ""
    @State private var confirmDeletion = false
    @State private var showSample = false
    @State private var choosingAudio = false
    @State private var importOwner: String?
    private var recording: Bool { model.recorder?.isRecording == true }
    private var accountLocked: Bool { model.busy || model.isSyncing || recording || model.recorder?.isFinalizing == true }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        #if LOCAL_UPLOAD
                        Text("Upload test only · \(model.server)").font(.headline)
                        #endif
                        if let message = model.message { notice(message, icon: "info.circle") }
                        if let warning = model.refreshWarning { notice(warning, icon: "arrow.clockwise") }
                        #if DEBUG && LOCAL_PIP
                        if model.account != nil {
                            LocalCallEntry(local: model.pipCall)
                        } else {
                            Button("Sign in to sample account") { model.signInSample() }
                        }
                        #else
                        #if DEBUG && targetEnvironment(simulator) && !LOCAL_UPLOAD
                        if AppModel.simulatingUpload {
                            recorderSection
                        } else {
                            home
                        }
                        #else
                        home
                        #endif
                        #endif
                    }.padding(16).frame(maxWidth: 720).frame(maxWidth: .infinity)
                        .buttonStyle(JarActionStyle())
                }
                .onChange(of: model.library.pageIndex) {
                    proxy.scrollTo("memo-results", anchor: .top)
                }
            }
            #if DEBUG
            .safeAreaInset(edge: .top) {
                if model.uploadTest.paused {
                    uploadStatus.padding(.horizontal).background(JarStyle.page)
                }
            }
            #endif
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
            .fileImporter(isPresented: $choosingAudio, allowedContentTypes: [.audio] + (RecordingFormat.allCases.map(\.rawValue) + ["opus"]).compactMap { UTType(filenameExtension: $0) }) { result in
                guard let owner = importOwner, owner == model.account?.id else { return }
                switch result {
                case .success(let url): Task { await model.importAudio(url, owner: owner) }
                case .failure(let error): model.message = error.localizedDescription
                }
            }
            .sheet(isPresented: $showAccount, onDismiss: { deletionPassword = "" }) { accountSheet }
            #if !LOCAL_UPLOAD && !LOCAL_PIP
            .sheet(isPresented: $showDeviceOnly) { DeviceOnlyUnlockView(model: model) }
            #endif
            .sheet(isPresented: $showSample) { SampleMemoView(playback: model.playback, callActive: model.callActive) }
            .sheet(item: $signedOutForm) { form in
                SignedOutView(form: form, minorSelected: { band in
                    model.declaredLocalMinorBand = band
                    model.api?.accessSuspended = true
                    signedOutForm = nil
                }) {
                    email = form.email
                    password = ""
                    signedOutForm = nil
                    passwordFocused = true
                }
            }
            .onChange(of: model.account?.id) { showSample = false }
            .overlay { if model.account == nil, let reason = model.busyReason { ProgressView().padding(20).background(.regularMaterial, in: Capsule()).accessibilityLabel(reason) } }
            .refreshable { await model.pullToRefresh() }
            .task { await model.refresh(); await model.sync() }
            .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged)) { _ in model.pip.updateDay() }
            .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in model.pip.updateDay() }
            .onChange(of: scenePhase) { _, phase in
                #if LIVE_PIP || (DEBUG && LOCAL_PIP)
                model.pipCall.sceneChanged(phase)
                #endif
                if phase == .active {
                    model.pip.updateDay()
                    #if !LOCAL_UPLOAD && !LOCAL_PIP
                    if #available(iOS 26.2, *) { return } // AgeAccessView refreshes after checking.
                    #endif
                    Task { await model.refresh(); await model.sync() }
                }
                else { model.playback.suspend() }
            }
        }
        #if LIVE_PIP
        .safeAreaInset(edge: .bottom) {
            if model.account != nil && model.processingAllowed {
                LiveCallBar(model: model)
            }
        }
        #endif
        .preferredColorScheme(appearance.colorScheme)
    }

    @ViewBuilder private var home: some View {
        if model.account == nil {
            signIn
            #if !LOCAL_UPLOAD && !LOCAL_PIP
            Button("Private recordings on this iPhone") { showDeviceOnly = true }
                .buttonStyle(JarActionStyle(primary: false))
            #endif
        } else {
            if model.processingChoice == nil { processingPermission.jarCard() }
            if model.processingAllowed { AskPipButton(model: model) }
            recorderSection
            #if !LOCAL_UPLOAD && !LOCAL_PIP
            Button("Private recordings on this iPhone") { showDeviceOnly = true }
                .buttonStyle(JarActionStyle(primary: false)).disabled(model.busy || model.callActive || model.recorder?.isRecording == true)
            #endif
            #if DEBUG
            debugControls
            #endif
            library
        }
    }

    @ViewBuilder private var recorderSection: some View {
        #if DEBUG
        if !model.uploadTest.paused && (model.pauseNextUpload || model.uploadTest.outcome != nil) {
            uploadStatus
        }
        #endif
        recorderCard
            #if DEBUG && targetEnvironment(simulator) && !LOCAL_UPLOAD && !LOCAL_PIP
            .disabled(AppModel.simulatingUpload)
            #endif
    }

    private var canSignIn: Bool {
        !model.busy && !model.isSyncing && model.api != nil && !email.isEmpty && !password.isEmpty
    }

    private func dismissSignInKeyboard() {
        emailFocused = false
        passwordFocused = false
    }

    private func submitSignIn() {
        guard canSignIn else { return }
        showPassword = false
        dismissSignInKeyboard()
        guard let address = validatedSignInEmail(email) else {
            signInError = "Enter a valid email address, like you@example.com."
            showingSignInError = true
            return
        }
        Task {
            do {
                try await model.login(email: address, password: password)
                password = ""
            } catch {
                if (error as? APIError)?.status == 403 {
                    signInError = "Verify your email before signing in. Choose “Verify email” to enter or request a code."
                } else if let error = error as? APIError, error.status == 400 {
                    signInError = "Check your email and password, or reset your password."
                } else {
                    signInError = error.localizedDescription
                }
                showingSignInError = true
            }
        }
    }

    private func openForm(_ entry: SignedOutForm.Entry) {
        guard let api = model.api, !accountLocked, model.account == nil else { return }
        showPassword = false
        dismissSignInKeyboard()
        password = ""
        let form = SignedOutForm(api: api, email: email, entry: entry)
        form.cloudAgeConfirmed = model.cloudSignupConfirmed
        signedOutForm = form
    }

    private var sampleButton: some View {
        Button {
            showPassword = false
            dismissSignInKeyboard()
            showSample = true
        } label: {
            Label("Explore a sample memo", systemImage: "waveform").frame(minHeight: 44)
        }.disabled(accountLocked)
    }

    private var passwordField: some View {
        HStack(spacing: 4) {
            SignInPasswordField(
                text: $password,
                visible: showPassword,
                focused: $passwordFocused,
                submit: submitSignIn
            )
            .privacySensitive()

            Button {
                showPassword.toggle()
            } label: {
                Image(systemName: showPassword ? "eye.slash" : "eye")
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(showPassword ? "Hide password" : "Show password")
        }
        .jarInput(focused: passwordFocused)
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { showPassword = false }
        }
        .onDisappear { showPassword = false }
    }

    private var signIn: some View {
        VStack(spacing: 24) {
            VStack(alignment: .leading, spacing: 16) {
                Text("Sign in").font(JarStyle.heading())
                Text("Your memos are private by default. Public links share text, never audio or drafts.").font(JarStyle.body(15)).foregroundStyle(JarStyle.muted)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Email").font(.subheadline.weight(.semibold))
                    TextField("you@example.com", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .focused($emailFocused)
                        .submitLabel(.next)
                        .onSubmit { passwordFocused = true }
                        .jarInput(focused: emailFocused)
                    Text("Password").font(.subheadline.weight(.semibold))
                    passwordField
                }.disabled(model.busy)
                Button(action: submitSignIn) {
                    Text("Sign in").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 10)
                }.buttonStyle(JarActionStyle(primary: true))
                    .disabled(!canSignIn)
                #if LOCAL_UPLOAD
                Text("Use only the disposable test account.").font(.subheadline)
                #else
                Group {
                    Button("Create an account") { openForm(.create) }
                    Button("Verify email") { openForm(.verify) }
                    Button("Reset your password") { openForm(.forgot) }
                }
                .frame(minHeight: 44)
                .disabled(accountLocked || model.api == nil)
                #endif
                recordingPrivacy
            }.jarCard()
            sampleButton
        }
        .alert("Couldn’t sign in", isPresented: $showingSignInError) {
            Button("OK") {
                if validatedSignInEmail(email) == nil { emailFocused = true }
            }
        } message: {
            Text(signInError)
        }
    }

    private var recorderCard: some View {
        let control = RecordControl(recording: recording, finalizing: model.recorder?.isFinalizing == true, busyReason: model.busyReason)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 24) {
                ThoughtJar(jar: model.library.jars.first(where: { $0.id == MemoFilter(weekContaining: Date()).week?.start }),
                           recorder: model.recorder)
                    .frame(width: 70, height: 92)
                    .overlay(alignment: .topTrailing) {
                        Image("Firefly").resizable().scaledToFit().frame(width: 40, height: 40).offset(x: 22, y: -16)
                    }.accessibilityHidden(true)
                Text(recording ? "Recording" : model.libraryState == .empty && !model.library.filter.active ? "Your jar is empty. Catch a thought." : "What’s on your mind?")
                    .font(JarStyle.heading(26)).fixedSize(horizontal: false, vertical: true)
            }.padding(.vertical, 8)
            if recording, let recorder = model.recorder {
                VStack(spacing: 10) {
                    Label("Recording", systemImage: "record.circle.fill").font(.subheadline.weight(.semibold))
                    if let started = recorder.startedAt {
                        Text(started, style: .timer).font(.system(size: 44, weight: .medium, design: .rounded)).monospacedDigit()
                    }
                    Label(recorder.activeMicrophone ?? "Checking input…", systemImage: "mic.fill")
                        .font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(JarStyle.muted)
                        .accessibilityLabel("Microphone: \(recorder.activeMicrophone ?? "Checking input")")
                    RecordingMeter(recorder: recorder)
                }
            }
            if model.callActive && !recording {
                Text("End your Pip call to record a thought.")
            } else if control.enabled {
                Button {
                    if recording { model.recorder?.stop() } else { Task { await model.startRecording() } }
                } label: {
                    HStack(spacing: 14) {
                        Image(systemName: recording ? "stop.fill" : "mic.fill")
                            .font(.system(size: 28, weight: .semibold))
                            .foregroundStyle(Color(red: 0.23, green: 0.16, blue: 0.10))
                            .frame(width: 56, height: 56).background(JarStyle.amber, in: Circle())
                            .overlay(Circle().stroke(JarStyle.amber.opacity(0.2), lineWidth: 4))
                        Text(control.label).font(.headline).foregroundStyle(JarStyle.ink)
                    }.frame(maxWidth: .infinity).padding(.vertical, 6)
                }.buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(control.label)
            } else {
                HStack(spacing: 14) {
                    ProgressView().accessibilityHidden(true)
                    Text(control.label).font(.headline).foregroundStyle(JarStyle.ink)
                }.frame(maxWidth: .infinity, minHeight: 56).padding(.vertical, 6)
            }
            Text(model.processingAllowed
                 ? "Record up to 15 minutes. When you stop, Thoughtjar saves the audio on this iPhone and automatically tries to upload it to your account for transcription."
                 : "Record up to 15 minutes. Recordings and imports stay on this iPhone until you allow OpenAI processing in Account.")
                .font(JarStyle.body(15, relativeTo: .subheadline)).foregroundStyle(JarStyle.muted)
            if !recording {
                Button {
                    importOwner = model.account?.id
                    choosingAudio = true
                } label: {
                    Label("Import audio from Files", systemImage: "folder").frame(minHeight: 44)
                }.disabled(accountLocked)
                Text("Imported audio follows the same upload process. MP3, M4A, WAV or Opus in Ogg/WebM · Up to 15 MB")
                    .font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(JarStyle.muted)
                Text("Using a headset? Connect it before you record.")
                    .font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(JarStyle.muted).multilineTextAlignment(.center)
            }
            if model.isSyncing {
                notice("Saved on iPhone · Syncing…\nYou can record another thought while syncing finishes.", icon: "arrow.triangle.2.circlepath")
            }
        }.jarCard()
    }

    private var library: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("Your memos").font(JarStyle.heading(22, relativeTo: .title2))
            ForEach(model.pendingDeletions) { target in
                VStack(alignment: .leading, spacing: 8) {
                    Text("Deletion incomplete: \(target.title)").font(.headline)
                    Text("Sync won’t upload this memo. Retry to finish removing it.")
                    DeleteMemoButton(model: model, target: target, retry: true)
                }.jarCard()
            }
            if !model.recordings.isEmpty {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 18) {
                        ForEach(model.recordings) { item in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(item.createdAt, format: .dateTime.year().month(.abbreviated).day().hour().minute().second()).font(.subheadline.weight(.semibold))
                                Text(model.recordingProgress.status(item))
                                    .font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(JarStyle.muted)
                                if let file = model.playbackURL(for: item) {
                                    PlaybackControls(id: item.id, model: model, durationMs: item.durationMs)
                                    ShareLink(item: file) { Label("Export audio", systemImage: "square.and.arrow.up").font(JarStyle.body(15, relativeTo: .subheadline)).frame(minHeight: 44) }
                                    if item.canDiscard {
                                        DiscardThoughtButton(savedAt: item.createdAt) {
                                            do { try await model.discard(item.id, localSelection: item) }
                                            catch {
                                                model.handleAuthorization(error)
                                                if model.account?.id == item.ownerID { model.message = error.localizedDescription }
                                            }
                                        }
                                        .id(item.phase)
                                        .disabled(accountLocked)
                                    }
                                }
                            }
                            Divider()
                        }
                    }.padding(.top, 16)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Label("On this iPhone (\(model.recordings.count))", systemImage: "iphone")
                            .font(.headline).foregroundStyle(JarStyle.ink)
                        let summary = model.recordingProgress.summary(model.recordings)
                        if !summary.isEmpty {
                            Text(summary).font(.subheadline).foregroundStyle(JarStyle.muted)
                        }
                    }
                }.jarCard()
                if !model.processingAllowed {
                    Button("Review upload permission") { showAccount = true }
                } else {
                    Button { Task { await model.sync() } } label: {
                        Label(model.isSyncing ? "Syncing saved recordings…" : "Sync saved recordings", systemImage: "arrow.triangle.2.circlepath").frame(minHeight: 44)
                    }.disabled(accountLocked)
                }
            }
            LibraryFilters(model: model).id(model.account?.id)
            if model.library.loading || model.libraryState == .loading {
                ProgressView("Loading your memos…")
            } else if model.libraryState == .unavailable {
                Button("Try again") { Task { await model.browse(model.library.filter) } }
                    .disabled(accountLocked)
            } else if model.libraryState == .empty && model.library.filter.active {
                Text("No matching memos. Try a different search or week.").foregroundStyle(JarStyle.muted)
            } else if model.libraryState == .empty {
                VStack(spacing: 12) {
                    Image("Firefly").resizable().scaledToFit().frame(width: 64, height: 64).accessibilityHidden(true)
                    Text("Your jar is empty. Catch a thought.").font(JarStyle.heading(22, relativeTo: .title2))
                    Text("Your synced thoughts will appear here, with a summary and transcript.").foregroundStyle(JarStyle.muted)
                    sampleButton
                }.multilineTextAlignment(.center).frame(maxWidth: .infinity).jarCard()
            }
            if model.library.canAdvance || model.library.pageIndex > 0 {
                pagination.id("memo-results")
            }
            ForEach(model.library.days(currentPageOnly: true)) { day in
                Text(day.id?.formatted(date: .complete, time: .omitted) ?? "Unknown date")
                    .font(.headline).accessibilityAddTraits(.isHeader)
                ForEach(day.memos) { memo in
                    NavigationLink { MemoView(memo: memo, model: model) } label: {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(alignment: .top) {
                                Text(memo.title ?? "New memo").font(JarStyle.heading(18, relativeTo: .headline)).foregroundStyle(JarStyle.ink)
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(JarStyle.link).padding(.top, 7)
                            }
                            Text(memo.summary ?? memo.status.capitalized).font(JarStyle.body(15)).foregroundStyle(JarStyle.muted).lineLimit(2)
                            MemoMetadata(memo: memo)
                            MemoTags(tags: memo.tags ?? [])
                        }.jarCard().contentShape(RoundedRectangle(cornerRadius: 10))
                    }.buttonStyle(.plain)
                }
            }
            if model.library.failed && model.library.hasMore {
                Text("Couldn’t update this list. Your loaded memos are still here.")
                    .font(.subheadline).foregroundStyle(JarStyle.muted)
            }
            if !model.library.memos.isEmpty && (model.library.canAdvance || model.library.pageIndex > 0) {
                pagination
            }
        }
    }

    private var pagination: some View {
        let library = model.library
        return HStack {
            Button { library.previousPage() } label: {
                Image(systemName: "chevron.left").frame(minWidth: 20, minHeight: 30)
            }
            .accessibilityLabel("Previous page")
            .disabled(library.pageIndex == 0)
            Spacer()
            Text(library.hasMore ? "Page \(library.pageIndex + 1)" : "Page \(library.pageIndex + 1) of \(library.lastLoadedIndex + 1)")
                .font(JarStyle.heading(16, relativeTo: .headline))
            Spacer()
            Button {
                Task {
                    let filter = library.filter
                    let owner = model.account?.id
                    let currentPage = library.pageIndex
                    // Newly fetched rows can fill the current page before the next one.
                    if library.currentPageNeedsMore {
                        await model.browse(filter, more: true)
                        return
                    }
                    if library.needsMoreForNextPage && !model.browseBlocked {
                        await model.browse(filter, more: true)
                    }
                    guard owner == model.account?.id, filter == library.filter,
                          currentPage == library.pageIndex else { return }
                    library.nextPage()
                }
            } label: {
                Image(systemName: "chevron.right").frame(minWidth: 20, minHeight: 30)
            }
            .accessibilityLabel("Next page")
            .disabled(!library.canAdvance || (model.browseBlocked && library.pageIndex >= library.lastLoadedIndex))
        }
        .disabled(library.loading)
    }

    private func accountAction(_ title: String, icon: String, accessory: String? = nil) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).frame(width: 22).accessibilityHidden(true)
            Text(title).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if let accessory {
                Image(systemName: accessory).imageScale(.small).accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 36)
    }

    private var processingPermission: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("OpenAI processing").font(.headline)
            Text("Allow Thoughtjar to upload pending and future recordings and imports to Harakumo and send audio to OpenAI for transcription. OpenAI also processes memo text, questions and conversation history for summaries, Pip, drafts, reminders and spoken recaps.")
            #if LIVE_PIP
            Text("During a Pip call, microphone audio goes directly to OpenAI.")
            #endif
            Text("You can record and play audio without sharing. Change this choice in Account on this iPhone. Turning it off stops future requests and leaves existing online memos in place.")
            if model.processingAllowed {
                Button { model.setProcessingAllowed(false) } label: {
                    accountAction("Stop sharing with OpenAI", icon: "hand.raised")
                }
            } else {
                Button { model.setProcessingAllowed(true) } label: {
                    accountAction("Allow OpenAI processing and sync", icon: "icloud.and.arrow.up")
                }
                if model.processingChoice == nil {
                    Button { model.setProcessingAllowed(false) } label: {
                        accountAction("Keep recordings on this iPhone", icon: "iphone")
                    }
                }
            }
        }
        .buttonStyle(JarActionStyle())
        .disabled(model.callActive || model.busy || (!model.processingAllowed && accountLocked))
    }

    private var recordingPrivacy: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Thoughtjar saves recordings and imported audio on this iPhone first, then automatically tries to upload them to your account if you allow OpenAI processing. A copy stays on this iPhone after sync.")
            #if LOCAL_UPLOAD
            Text("Use synthetic audio only. Uploads go to the private test Mac.")
            #else
            Text("With your permission, Harakumo stores your audio in your account. Thoughtjar sends the audio to OpenAI for transcription.")
            Link(destination: URL(string: "https://thoughtjar.app/privacy")!) {
                accountAction("Privacy policy", icon: "lock.shield", accessory: "arrow.up.right")
            }
            .buttonStyle(JarActionStyle())
            #endif
        }
        .font(JarStyle.body(15, relativeTo: .subheadline))
        .foregroundStyle(JarStyle.muted)
    }

    private var accountSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("Your space").font(JarStyle.heading())
                    Label(model.account?.email ?? "", systemImage: "person.crop.circle").textSelection(.enabled)
                    recordingPrivacy
                    #if !LOCAL_UPLOAD && !LOCAL_PIP
                    NavigationLink {
                        PlusView(model: model)
                    } label: {
                        accountAction("Plan and usage", icon: "chart.bar", accessory: "chevron.right")
                    }
                    processingPermission
                    #endif
                    if model.processingAllowed {
                        Text("Offline? When you’re back online, tap “Sync saved recordings” to retry.")
                    }
                    Text("Signing out leaves local copies on this iPhone for this account.")
                        .foregroundStyle(JarStyle.muted)
                    Button(role: .destructive) {
                        Task { await model.logout(); if model.account == nil { showAccount = false } }
                    } label: {
                        accountAction("Sign out everywhere", icon: "rectangle.portrait.and.arrow.right")
                    }
                    .disabled(accountLocked)
                    #if !LOCAL_UPLOAD && !LOCAL_PIP
                    NavigationLink {
                        deletionForm
                    } label: {
                        accountAction("Delete Account", icon: "trash", accessory: "chevron.right")
                    }
                    .buttonStyle(JarActionStyle(destructive: true))
                    .disabled(accountLocked || model.callActive)
                    #endif
                    if accountLocked { Text("Finish recording, saving, or syncing before signing out.").font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(JarStyle.muted) }
                    if let message = model.message { notice(message, icon: "info.circle") }
                }.jarCard().padding(20).buttonStyle(JarActionStyle())
            }.background(JarStyle.page).foregroundStyle(JarStyle.ink)
                .navigationTitle("Account").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showAccount = false } } }
        }
    }

    private var deletionForm: some View {
        Form {
            Section("Permanently delete this account?") {
                Text(model.account?.email ?? "")
                Text("This removes your account, online recordings, transcripts, drafts and stories. Shared links stop working. Copies exported or saved by others remain.")
                Text("All recordings for this account on this iPhone will be erased, including unsynced audio. Save anything you want to keep first. Copies on other devices may remain.")
            }
            Section {
                SecureField("Current password", text: $deletionPassword)
                    .textContentType(.password)
                    .disabled(model.busy)
                    .onChange(of: deletionPassword) { _, password in
                        if !password.isEmpty { model.deletionError = nil }
                    }
                Button("Delete Account", role: .destructive) { confirmDeletion = true }
                    .disabled(deletionPassword.isEmpty || accountLocked || model.callActive)
                if let reason = model.busyReason { ProgressView(reason) }
                if let error = model.deletionError { Text(error) }
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack {
                Text("Deleting your account does not cancel an Apple subscription. Cancel Plus separately to stop billing.").font(.footnote)
                Link("Manage Subscription", destination: URL(string: "https://apps.apple.com/account/subscriptions")!)
            }.padding().background(.regularMaterial)
        }
        .navigationTitle("Delete Account")
        .navigationBarBackButtonHidden(model.busy)
        .interactiveDismissDisabled(model.busy)
        .onDisappear {
            deletionPassword = ""
            model.deletionError = nil
        }
        .alert("Delete this account and its recordings forever?", isPresented: $confirmDeletion) {
            Button("Permanently Delete Account", role: .destructive) {
                let password = deletionPassword
                deletionPassword = ""
                Task {
                    await model.deleteAccount(password: password)
                    if model.account == nil { showAccount = false }
                }
            }
            Button("Cancel", role: .cancel) { deletionPassword = "" }
        }
    }

    private func notice(_ text: String, icon: String) -> some View {
        Label(text, systemImage: icon).font(JarStyle.body(15, relativeTo: .subheadline)).foregroundStyle(JarStyle.muted).jarCard()
            .accessibilityLabel("Status: \(text)")
    }
    #if DEBUG
    private var pauseInstructions: String {
        #if targetEnvironment(simulator) && !LOCAL_UPLOAD && !LOCAL_PIP
        if AppModel.simulatingUpload { return "Resume to simulate network loss. No connection change needed." }
        #endif
        return "Turn on Airplane Mode with Wi-Fi off, then resume. Wait for a network error before reconnecting."
    }

    private var uploadStatus: some View {
        let test = model.uploadTest
        return VStack(alignment: .leading, spacing: 8) {
            #if targetEnvironment(simulator) && !LOCAL_UPLOAD && !LOCAL_PIP
            if AppModel.simulatingUpload {
                Text("Simulator fixture · Synthetic counts · No network").font(.caption.bold())
                if test.outcome != nil {
                    Button("Rearm fixture") { model.pauseNextUpload = true }
                } else if !test.paused {
                    Button("Simulate partial send") { model.simulateUpload(partial: true) }
                    Button("Simulate failure before pause") { model.simulateUpload(partial: false) }
                }
            }
            #endif
            if test.paused {
                Label("Paused during upload", systemImage: "pause.circle.fill").font(.headline)
            } else if model.pauseNextUpload && test.pauseBytes == nil {
                Label("Upload pause armed", systemImage: "timer").font(.headline)
            } else {
                Text("Upload test · Debug").font(.headline)
            }
            if let stage = test.stage {
                Text(stage.rawValue)
                Text(test.bytes?.description ?? "URLSession: no byte report")
                    .monospacedDigit()
                if let pause = test.pauseBytes, !test.paused {
                    Text("At pause: \(pause.description)").font(.caption).monospacedDigit()
                }
            }
            if test.paused {
                Text(pauseInstructions).font(.caption)
                Button { model.resumeUpload() } label: {
                    Text("Resume upload").bold()
                }.buttonStyle(JarActionStyle(primary: true))
                Button("Cancel test upload", role: .destructive) { model.cancelPausedUpload() }
            }
            if let outcome = test.outcome { Text(outcome).bold() }
        }.frame(maxWidth: .infinity, alignment: .leading).jarCard()
    }

    private var debugControls: some View {
        DisclosureGroup("Sync testing · Debug build") {
            VStack(alignment: .leading, spacing: 14) {
                if model.syncPaused {
                    Text("Paused after upload. Audio is saved; transcript processing has not started.")
                    Text("Turn on Airplane Mode and turn Wi-Fi off, then resume to test recovery.")
                        .font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(.secondary)
                    Button("Resume sync") { Task { await model.resumeSync() } }
                        .disabled(model.busy || model.isSyncing)
                } else {
                    Toggle("Pause next upload partway through", isOn: $model.pauseNextUpload)
                        .disabled(model.busy || model.isSyncing || model.pauseNextSync)
                    Toggle("Pause next sync after upload", isOn: $model.pauseNextSync)
                        .disabled(model.busy || model.isSyncing || model.pauseNextUpload)
                    Text("Pauses once before transcript processing. Normal sync resumes after the test.")
                        .font(JarStyle.body(13, relativeTo: .caption)).foregroundStyle(.secondary)
                }
            }
        }.jarCard()
    }
    #endif
}

private struct LibraryFilters: View {
    let model: AppModel
    @State private var draft = MemoFilterDraft()
    @FocusState private var focused: Bool

    private var filter: MemoFilter { draft.filter }
    private var tooLong: Bool { filter.search.utf16.count > 200 }

    private var shelf: some View {
        let current = MemoFilter(weekContaining: Date()).week?.start
        return ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: 8) {
                ForEach(model.library.jars) { jar in
                    let selected = model.library.filter.week?.start == jar.id
                    let label = jar.id == current ? "This week" : jar.id.formatted(date: .abbreviated, time: .omitted)
                    let unfinished = jar.unfinishedCount
                    Button {
                        apply(draft.toggleJar(jar.id, applied: model.library.filter))
                    } label: {
                        VStack(spacing: 4) {
                            ThoughtJar(jar: jar).frame(width: 54, height: 71)
                            Text(label).font(.subheadline.bold())
                            Text("\(jar.fireflies.count) \(jar.fireflies.count == 1 ? "memo" : "memos")")
                            Label("\(unfinished) unfinished", systemImage: "circle")
                                .opacity(unfinished == 0 ? 0 : 1)
                                .accessibilityHidden(unfinished == 0)
                        }
                        .font(.caption).padding(8)
                        .background(selected ? JarStyle.chip : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityHint(selected ? "Remove the week filter" : "Filter memos by this week")
                }
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !model.library.jars.isEmpty { shelf }
            if model.library.timelineFailed {
                Text("Weekly jars couldn’t refresh. Pull down to retry.").font(.caption).foregroundStyle(JarStyle.muted)
            }
            HStack {
                Image(systemName: "magnifyingglass").foregroundStyle(JarStyle.muted)
                TextField("Search memos", text: $draft.search,
                          prompt: Text("Search memos").foregroundColor(JarStyle.muted))
                    .submitLabel(.search).focused($focused)
                    .onSubmit { if !tooLong { apply(filter) } }
            }.jarInput(focused: focused)
            if tooLong { Text("Shorten your search to 200 characters.").font(.caption) }
            Toggle("Filter by week", isOn: $draft.weekOnly)
            if let week = filter.week {
                DatePicker("Choose a day", selection: $draft.date, displayedComponents: .date)
                Text("Week of \(week.start.formatted(date: .complete, time: .omitted))")
                    .font(.subheadline).foregroundStyle(JarStyle.muted)
            }
            HStack {
                Button("Apply filters") { apply(filter) }
                    .buttonStyle(JarActionStyle(primary: true)).disabled(tooLong)
                Spacer()
                if model.library.filter.active || !draft.search.isEmpty || draft.weekOnly {
                    Button("Clear filters") {
                        draft = MemoFilterDraft()
                        apply(MemoFilter())
                    }
                }
            }.frame(minHeight: 44)
            if filter != model.library.filter {
                Text("Apply filters to update results.").font(.caption)
            }
        }.jarCard()
        .disabled(model.browseBlocked)
        .onAppear {
            draft = MemoFilterDraft(model.library.filter)
        }
    }

    private func apply(_ selection: MemoFilter) {
        focused = false
        Task { await model.browse(selection) }
    }
}

private struct MemoMetadata: View {
    let memo: Memo
    private var date: Date? { memoDate(memo.createdAt) }
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack { dateLabel; Spacer(); duration }
            VStack(alignment: .leading, spacing: 6) { dateLabel; duration }
        }.font(JarStyle.body(14, relativeTo: .caption)).foregroundStyle(JarStyle.muted)
    }
    @ViewBuilder private var dateLabel: some View {
        if let date { Text(date, format: .dateTime.month(.abbreviated).day().year().hour().minute()) }
        else { Text("Saved thought") }
    }
    private var duration: some View {
        Label("\(max(0, memo.durationMs) / 60_000):\(String(format: "%02d", max(0, memo.durationMs) / 1000 % 60))", systemImage: "waveform")
            .monospacedDigit()
    }
}

private struct DiscardThoughtButton: View {
    var savedAt: Date? = nil
    let discard: @MainActor () async -> Void
    @State private var confirming = false

    var body: some View {
        Button("Discard unfinished thought", role: .destructive) { confirming = true }
            .confirmationDialog("Discard this unfinished thought and its local audio?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Discard thought", role: .destructive) { Task { await discard() } }
                Button("Cancel", role: .cancel) { }
            } message: {
                if let savedAt {
                    Text("Saved \(savedAt.formatted(date: .abbreviated, time: .standard)). If offline, removal will finish when sync resumes.")
                }
            }
    }
}

struct PlaybackControls: View {
    let id: UUID
    let model: AppModel
    var durationMs: Int = 0
    var localAction: (() -> Void)? = nil
    private func play() {
        if let localAction { localAction() }
        else { model.play(id) }
    }
    private var selected: Bool { model.playback.memoID == id }
    private var duration: Double { selected && model.playback.duration > 0 ? model.playback.duration : Double(durationMs) / 1000 }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                Button(action: play) {
                    ZStack {
                        if selected && model.playback.loading { ProgressView().tint(JarStyle.ink) }
                        else { Image(systemName: selected && model.playback.playing ? "pause.fill" : "play.fill").font(.system(size: 20, weight: .semibold)) }
                    }.frame(width: 56, height: 56)
                        .foregroundStyle(Color(red: 0.23, green: 0.16, blue: 0.10))
                        .background(JarStyle.amber, in: Circle())
                }.buttonStyle(.plain)
                    .accessibilityLabel(selected && model.playback.loading ? "Loading audio" : selected && model.playback.playing ? "Pause" : "Play audio")
                    .disabled(model.audioBlocked || (selected && model.playback.loading))
                VStack(alignment: .leading, spacing: 0) {
                    Slider(value: Binding(get: { selected ? model.playback.elapsed : 0 }, set: { model.playback.seek($0) }), in: 0...max(1, duration))
                        .tint(JarStyle.amber).accessibilityLabel("Audio position")
                        .disabled(!selected || model.playback.duration <= 0 || model.audioBlocked)
                    Text("\(clock(selected ? model.playback.elapsed : 0)) / \(clock(duration))")
                        .font(JarStyle.body(14, relativeTo: .caption)).monospacedDigit().foregroundStyle(JarStyle.muted)
                }
            }
            if model.audioBlocked { Text(model.callActive ? "End your Pip call to play audio." : "Playback is available after recording and saving finish.").font(JarStyle.body(13, relativeTo: .caption)) }
            if selected, let error = model.playback.error {
                Text(error).font(JarStyle.body(13, relativeTo: .caption))
                Button("Retry audio") { model.playback.stop(clearCache: true); play() }.disabled(model.audioBlocked)
            }
        }
    }
    private func clock(_ value: Double) -> String {
        let seconds = Int(max(0, value.isFinite ? value : 0))
        return "\(seconds / 60):\(String(format: "%02d", seconds % 60))"
    }
}

private struct DeleteMemoButton: View {
    let model: AppModel
    let target: MemoDeletion
    let retry: Bool
    @State private var prompt = MemoDeletionPrompt()
    @State private var confirming = false
    @State private var deleting = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let failure {
                Text(failure).font(.callout)
            }
            if deleting {
                ProgressView("Deleting memo…")
            } else {
                Button(retry || failure != nil ? "Retry deletion" : "Delete memo", role: .destructive) {
                    prompt.present(target)
                    confirming = true
                }
                .frame(minHeight: 44)
                .disabled(model.audioBlocked || model.isSyncing)
            }
        }
        .confirmationDialog("Permanently delete “\(prompt.selection?.title ?? target.title)”?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Delete permanently", role: .destructive) {
                guard !deleting, let selection = prompt.confirm() else { return }
                deleting = true; failure = nil
                Task {
                    defer { deleting = false }
                    do { try await model.deleteMemo(selection) }
                    catch {
                        model.handleAuthorization(error)
                        failure = "Deletion didn’t finish. \(error.localizedDescription)"
                    }
                }
            }
            Button("Cancel", role: .cancel) { prompt.cancel() }
        } message: {
            Text("This removes the memo, audio, transcript, drafts and public link from your account, plus its recording and queued upload on this iPhone. It also clears this Pip conversation. This can’t be undone.")
        }
    }
}

struct MemoView: View {
    @State var memo: Memo
    var isPipSource = false
    let model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var working = false
    private var deletionPending: Bool {
        model.pendingDeletions.contains { $0.id == UUID(uuidString: memo.id) }
    }
    @State private var transcriptExpanded = false
    @State private var transcriptEmail = TranscriptEmail()
    @State private var draftKind = DraftKind.todo
    @State private var selectedDraftID: String?
    @State private var quoteRequest = 0
    @State private var refreshID = UUID()
    var body: some View {
        Group {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(memo.title ?? "New memo").font(JarStyle.heading(32)).textSelection(.enabled)
                        MemoMetadata(memo: memo)
                        if let mood = memo.mood {
                            Text([mood, memo.energy.map { "\($0) energy" }].compactMap { $0 }.joined(separator: " · "))
                                .font(JarStyle.body(15)).foregroundStyle(JarStyle.muted)
                        }
                        MemoTags(tags: memo.tags ?? [])
                        if !model.processingAllowed {
                            Text("Allow OpenAI processing in Account to use transcription, Pip, drafts and reminders.")
                                .font(.subheadline).foregroundStyle(JarStyle.muted)
                        } else if !isPipSource {
                            AskPipButton(model: model).disabled(transcriptEmail.state == .sending)
                        }
                        if memo.status == "ready", let id = UUID(uuidString: memo.id) {
                            NavigationLink {
                                MemoSharingView(id: id, model: model)
                            } label: {
                                Label("Public link", systemImage: "link").frame(minHeight: 44)
                            }.disabled(transcriptEmail.state == .sending)
                        }
                    }
                    if let id = UUID(uuidString: memo.id) {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Original audio").font(JarStyle.heading(17, relativeTo: .headline))
                            PlaybackControls(id: id, model: model, durationMs: memo.durationMs)
                            if !deletionPending {
                                OriginalAudioExport(id: id, model: model, session: model.audioSessionID)
                                    .id(model.audioSessionID).id(id)
                            }
                        }.jarCard()
                    }
                    if let error { Label(error, systemImage: "info.circle").font(JarStyle.body(15, relativeTo: .subheadline)).foregroundStyle(JarStyle.muted).jarCard() }
                    if memo.isUnfinished && !deletionPending {
                        VStack(alignment: .leading, spacing: 12) {
                            Label(memo.status == "processing" ? "Your thought is taking shape…" : memo.status == "error" ? "Processing needs attention" : "Audio upload unfinished", systemImage: "waveform")
                            if let message = memo.error { Text(message).font(JarStyle.body(15, relativeTo: .subheadline)) }
                            if memo.canRetry && model.processingAllowed {
                                Button("Retry processing") { Task { await retry() } }.disabled(working || model.busy || model.isSyncing)
                            }
                            if memo.canDiscard {
                                DiscardThoughtButton { await discard() }
                                    .disabled(working || model.busy || model.isSyncing || model.audioBlocked)
                            }
                            if working { ProgressView() }
                        }.jarCard()
                    }
                    if let summary = memo.summary {
                        VStack(alignment: .leading, spacing: 14) {
                            Text("Summary").font(JarStyle.heading(17, relativeTo: .headline))
                            Text(summary).font(JarStyle.body(17.5)).lineSpacing(7).textSelection(.enabled)
                        }.jarCard()
                    }
                    if let quote = memo.pullQuote, !quote.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Quote").font(JarStyle.heading(17, relativeTo: .headline))
                            Text("“\(quote)”").font(JarStyle.heading(20, relativeTo: .title3)).lineSpacing(4).textSelection(.enabled)
                            if memo.quoteRange != nil {
                                Button("Show in transcript") { transcriptExpanded = true; quoteRequest += 1 }
                                    .font(JarStyle.body(15)).frame(minHeight: 44)
                            }
                        }.padding(20).frame(maxWidth: .infinity, alignment: .leading)
                            .background(JarStyle.quoteFill, in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(JarStyle.quoteText)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(JarStyle.glow.opacity(0.35), lineWidth: 1))
                            .overlay(alignment: .topTrailing) {
                                Image("Firefly").resizable().scaledToFit().frame(width: 40, height: 40).offset(x: -14, y: -22).accessibilityHidden(true)
                            }
                    }
                    if model.processingAllowed, memo.status == "ready", let id = UUID(uuidString: memo.id),
                       let transcript = memo.transcript, !transcript.isEmpty {
                        MemoReminderView(id: id, model: model).id(id).disabled(working)
                    }
                    if model.processingAllowed, memo.canGenerateDraft, let id = UUID(uuidString: memo.id),
                       let owner = model.account?.id, let api = model.api, !deletionPending {
                        DraftGenerator(kind: $draftKind, attempt: api.draftGeneration.attempt(for: id, kind: draftKind)) {
                            await generateDraft(for: id, owner: owner)
                        }.disabled(working || model.busy)
                    }
                    SavedDraftsView(drafts: memo.savedDrafts, delete: deleteDraft, selectedID: $selectedDraftID)
                        .id(memo.id).disabled(working || model.busy || deletionPending)
                    if let transcript = memo.transcript {
                        DisclosureGroup(isExpanded: $transcriptExpanded) {
                            TranscriptText(text: transcript,
                                           quoteRange: memo.quoteRange.map { NSRange($0, in: transcript) },
                                           quoteRequest: quoteRequest)
                                .padding(.top, 12)
                        } label: {
                            Text("Transcript").font(JarStyle.heading(17, relativeTo: .headline)).foregroundStyle(JarStyle.ink)
                                .frame(minHeight: 44)
                        }.jarCard()
                        if !transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                           let id = UUID(uuidString: memo.id), let owner = model.account?.id {
                            TranscriptEmailView(memoID: id, owner: owner, hasSummary: memo.summary?.isEmpty == false, model: model, email: $transcriptEmail)
                                .id(id).disabled(working)
                        }
                    }
                    if let owner = model.account?.id, let id = UUID(uuidString: memo.id),
                       !memo.canDiscard || deletionPending {
                        DeleteMemoButton(model: model,
                                         target: MemoDeletion(id: id, ownerID: owner, server: model.server,
                                                              title: memo.title ?? "Memo from \(memo.createdAt)"),
                                         retry: deletionPending)
                            .disabled(working)
                    }
                }.padding(16).frame(maxWidth: 720).frame(maxWidth: .infinity)
                    .buttonStyle(JarActionStyle())
            }
        }
        .background(JarStyle.page).foregroundStyle(JarStyle.ink)
        .navigationTitle("Memo").navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(transcriptEmail.state == .sending)
        .interactiveDismissDisabled(transcriptEmail.state == .sending)
        .toolbarBackground(JarStyle.page, for: .navigationBar)
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            await pollMemoDetail(ownerID: { model.account?.id }, current: { memo }, refresh: refresh)
        }
        .refreshable { await refresh() }
        .onDisappear { refreshID = UUID(); model.playback.stop() }
        .onChange(of: model.account?.id) { _, _ in dismiss() }
        .onChange(of: model.deletedIDs, initial: true) { _, ids in
            if let id = UUID(uuidString: memo.id), ids.contains(id) { dismiss() }
        }
        .onChange(of: scenePhase) { _, phase in if phase != .active { model.playback.suspend() } }
    }
    private func refresh() async {
        guard !working, let owner = model.account?.id, let id = UUID(uuidString: memo.id), let api = model.api else { return }
        let requestID = UUID(); refreshID = requestID
        do {
            let updated = try await api.memo(id: id)
            guard !Task.isCancelled, model.account?.id == owner, refreshID == requestID else { return }
            guard UUID(uuidString: updated.id) == id else { return }
            if let savedID = api.draftGeneration.reconcile(updated) { selectedDraftID = savedID }
            memo = updated; error = nil
        } catch {
            guard !Task.isCancelled, model.account?.id == owner, refreshID == requestID else { return }
            model.handleAuthorization(error); self.error = error.localizedDescription
        }
    }
    private func generateDraft(for id: UUID, owner: String) async {
        guard !working, !model.busy, !deletionPending, model.account?.id == owner,
              UUID(uuidString: memo.id) == id, let api = model.api else { return }
        refreshID = UUID()
        working = true
        defer { working = false }
        do {
            let updated = try await api.generateDraft(draftKind, from: memo)
            guard model.account?.id == owner, memo.id == updated.id, !deletionPending else { return }
            memo = updated
            selectedDraftID = updated.savedDrafts.first?.id
            error = nil
        } catch {
            guard model.account?.id == owner else { return }
            model.handleAuthorization(error)
        }
    }
    private func deleteDraft(_ draft: SavedDraft) async throws {
        guard !working, !model.busy, !deletionPending, let owner = model.account?.id, let api = model.api else { throw CancellationError() }
        refreshID = UUID()
        working = true
        defer { working = false }
        do {
            let updated = try await api.deleteDraft(draft, from: memo)
            guard model.account?.id == owner, memo.id == updated.id else { return }
            memo = updated
            error = nil
        } catch {
            guard model.account?.id == owner else { return }
            model.handleAuthorization(error)
            throw error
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


private struct DraftGenerator: View {
    @Binding var kind: DraftKind
    let attempt: DraftGeneration.Attempt?
    let generate: @MainActor () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Turn into").font(JarStyle.heading(17, relativeTo: .headline))
            Picker("Draft format", selection: $kind) {
                ForEach(DraftKind.allCases, id: \.self) { option in
                    Text(option.title).tag(option)
                }
            }.pickerStyle(.menu).frame(minHeight: 44)
            if let attempt, attempt.failure == nil {
                ProgressView("Creating draft…")
            } else {
                if let failure = attempt?.failure {
                    Label(failure, systemImage: "exclamationmark.circle")
                        .font(JarStyle.body(15)).foregroundStyle(JarStyle.muted)
                }
                Button(attempt == nil ? "Create draft" : "Retry draft") {
                    Task { await generate() }
                }.frame(minHeight: 44)
            }
        }.jarCard()
    }
}

private struct SavedDraftsView: View {
    let drafts: [SavedDraft]
    let delete: @MainActor (SavedDraft) async throws -> Void
    @Binding var selectedID: String?

    var body: some View {
        if let draft = drafts.selectedDraft(id: selectedID) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Saved drafts").font(JarStyle.heading(17, relativeTo: .headline))
                if drafts.count > 1 {
                    Menu {
                        Picker("Saved draft", selection: Binding(get: { draft.id }, set: { selectedID = $0 })) {
                            ForEach(Array(drafts.enumerated()), id: \.element.id) { index, item in
                                Text("\(index + 1). \(label(item))").tag(item.id)
                            }
                        }
                    } label: {
                        HStack {
                            Text(label(draft)).multilineTextAlignment(.leading)
                            Spacer()
                            Image(systemName: "chevron.up.chevron.down")
                        }.frame(minHeight: 44).contentShape(Rectangle())
                    }
                } else {
                    Text(label(draft)).foregroundStyle(JarStyle.muted)
                }
                DraftContent(draft: draft, delete: delete).id(draft)
            }.jarCard()
        }
    }

    private func label(_ draft: SavedDraft) -> String {
        guard let date = draft.createdAt.flatMap(memoDate) else { return draft.title }
        return "\(draft.title) · \(date.formatted(date: .abbreviated, time: .shortened))"
    }
}

private struct DraftContent: View {
    let draft: SavedDraft
    let delete: @MainActor (SavedDraft) async throws -> Void
    @State private var copied = false
    @State private var confirmingDelete = false
    @State private var deleting = false
    @State private var deletionError: String?

    var body: some View {
        Button {
            UIPasteboard.general.string = draft.content
            copied = true
        } label: {
            Label(copied ? "Copied" : "Copy draft", systemImage: copied ? "checkmark" : "doc.on.doc")
                .frame(minHeight: 44)
        }
        .task(id: copied) {
            guard copied else { return }
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            copied = false
        }
        Text(verbatim: draft.content).font(JarStyle.body(17.5)).lineSpacing(7).textSelection(.enabled)
        if let deletionError {
            Label(deletionError, systemImage: "exclamationmark.circle")
                .font(JarStyle.body(15)).foregroundStyle(JarStyle.muted)
        }
        if deleting {
            ProgressView("Deleting draft…")
        } else {
            Button(role: .destructive) { confirmingDelete = true } label: {
                Label("Delete draft", systemImage: "trash").frame(minHeight: 44)
            }
            .confirmationDialog("Delete this saved draft?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete draft", role: .destructive) {
                    Task {
                        deleting = true
                        deletionError = nil
                        defer { deleting = false }
                        do { try await delete(draft) }
                        catch is CancellationError { return }
                        catch { deletionError = "Couldn’t delete draft. \(error.localizedDescription)" }
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Your memo and any other drafts will stay. This can’t be undone.")
            }
        }
    }
}

/// A single selectable text layout preserves line spacing and wrapping across
/// quote boundaries. TextKit supplies the actual glyph location for navigation.
private struct TranscriptText: UIViewRepresentable {
    let text: String
    let quoteRange: NSRange?
    let quoteRequest: Int
    @ScaledMetric(relativeTo: .body) private var fontSize = 16.0

    final class Coordinator {
        var lastQuoteRequest = 0
    }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> TranscriptNativeView {
        let view = TranscriptNativeView(usingTextLayoutManager: false)
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return view
    }
    func updateUIView(_ view: TranscriptNativeView, context: Context) {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = fontSize * 0.45
        let content = NSMutableAttributedString(string: text, attributes: [
            .font: UIFont(name: "Inter-Regular", size: fontSize) ?? UIFont.systemFont(ofSize: fontSize),
            .foregroundColor: UIColor(JarStyle.ink),
            .paragraphStyle: paragraph,
        ])
        if let quoteRange {
            content.addAttributes([.underlineStyle: NSUnderlineStyle.single.rawValue, .underlineColor: UIColor(JarStyle.amber)], range: quoteRange)
            if quoteRequest > 0 {
                content.addAttribute(.backgroundColor, value: UIColor(JarStyle.glow).withAlphaComponent(0.13), range: quoteRange)
            }
        }
        if !view.attributedText.isEqual(to: content) { view.attributedText = content }
        guard quoteRequest != context.coordinator.lastQuoteRequest else { return }
        context.coordinator.lastQuoteRequest = quoteRequest
        guard let quoteRange, quoteRange.length > 0 else { return }
        view.pendingQuoteRange = quoteRange
        view.setNeedsLayout()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: TranscriptNativeView, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0 else { return nil }
        return uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    }
}


private struct MemoTags: View {
    let tags: [String]
    var body: some View {
        TagLayout {
            ForEach(Array(tags.enumerated()), id: \.offset) { _, tag in
                Text(tag).font(JarStyle.body(13, relativeTo: .caption).weight(.semibold))
                    .foregroundStyle(JarStyle.quoteText).padding(.horizontal, 8).padding(.vertical, 3)
                    .background(JarStyle.chip, in: RoundedRectangle(cornerRadius: 6))
            }
        }
    }
}

/// Match the web's wrapping tag row, including large accessibility text.
private struct TagLayout: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrangement(width: proposal.width ?? 320, subviews: subviews).size
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrangement(width: bounds.width, subviews: subviews)
        for (index, point) in result.points.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), anchor: .topLeading,
                                 proposal: ProposedViewSize(width: bounds.width, height: nil))
        }
    }
    private func arrangement(width: CGFloat, subviews: Subviews) -> (size: CGSize, points: [CGPoint]) {
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0
        var points: [CGPoint] = []
        for view in subviews {
            let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0 && x + size.width > width { x = 0; y += rowHeight + 6; rowHeight = 0 }
            points.append(CGPoint(x: x, y: y)); x += size.width + 6; rowHeight = max(rowHeight, size.height)
        }
        return (CGSize(width: width, height: y + rowHeight), points)
    }
}


private final class TranscriptNativeView: UITextView {
    var pendingQuoteRange: NSRange?
    override func layoutSubviews() {
        super.layoutSubviews()
        guard pendingQuoteRange != nil, window != nil else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let range = self.pendingQuoteRange, self.window != nil else { return }
            var ancestor = self.superview
            while let candidate = ancestor, !(candidate is UIScrollView) { ancestor = candidate.superview }
            guard let scroll = ancestor as? UIScrollView else { return }
            self.pendingQuoteRange = nil
            scroll.layoutIfNeeded()
            self.layoutManager.ensureLayout(for: self.textContainer)
            let glyphs = self.layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            let passage = self.layoutManager.boundingRect(forGlyphRange: glyphs, in: self.textContainer)
            let target = self.convert(passage, to: scroll)
            let insets = scroll.adjustedContentInset
            let visibleHeight = max(1, scroll.bounds.height - insets.top - insets.bottom)
            // Center the complete passage inside the unobscured viewport. A
            // quote taller than the screen starts at its first line instead.
            let desiredY = target.height + 48 <= visibleHeight
                ? target.midY - visibleHeight / 2 - insets.top
                : target.minY - 24 - insets.top
            let minimumY = -insets.top
            let maximumY = max(minimumY, scroll.contentSize.height - scroll.bounds.height + insets.bottom)
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x,
                                            y: min(maximumY, max(minimumY, desiredY))), animated: true)
        }
    }
}
