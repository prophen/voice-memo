#if !LOCAL_UPLOAD && !LOCAL_PIP
@preconcurrency import DeclaredAgeRange
import SwiftUI
import LocalAuthentication
import ThoughtjarCore

@MainActor @Observable
final class LocalListeningAccess {
    private var context: LAContext?
    private var unlockedSession: UUID?
    private(set) var failed = false
    var authenticating: Bool { context != nil }

    func isUnlocked(for session: UUID) -> Bool { unlockedSession == session }

    func unlock(session: UUID, authenticate: @MainActor (LAContext) async throws -> Bool) async {
        guard context == nil else { return }
        let request = LAContext()
        context = request
        failed = false
        let success = try? await authenticate(request)
        // A result delivered after lock or a new challenge must be ignored.
        guard context === request else { return }
        context = nil
        failed = success != true
        unlockedSession = failed ? nil : session
    }

    func lock() {
        context?.invalidate()
        context = nil
        unlockedSession = nil
        failed = false
    }
}

// Only this wrapper touches Apple's age API. The restricted experience itself
// works on older iOS versions and can be tested with injected outcomes.
@available(iOS 26.2, *)
struct AppleAgeAccessView<Content: View>: View {
    let model: AppModel
    @ViewBuilder let content: () -> Content
    @Environment(\.requestAgeRange) private var requestAgeRange

    var body: some View {
        AgeAccessView(model: model, check: check, content: content)
    }

    @MainActor private func check() async -> AgeAccess {
        await AgeAccess.evaluate {
            #if DEBUG && targetEnvironment(simulator)
            if OfflineAudioExport.listeningFixture { throw URLError(.notConnectedToInternet) }
            if ProcessInfo.processInfo.arguments.contains("-uiTestNoAgeRequirement") { return false }
            if ProcessInfo.processInfo.arguments.contains("-uiTestTeenAge") { return true }
            #endif
            let service = AgeRangeService.shared
            if #available(iOS 26.4, *) {
                let features = try await service.requiredRegulatoryFeatures
                return features.contains(.declaredAgeRangeRequired)
            }
            return try await service.isEligibleForAgeFeatures
        } requestLowerBound: {
            #if DEBUG && targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("-uiTestTeenAge") { return 13 }
            #endif
            try Task.checkCancellation()
            let response = try await requestAgeRange(ageGates: 13, 16, 18)
            guard case .sharing(let range) = response else { throw AgeAccess.SharingError.declined }
            return range.lowerBound
        }
    }
}

private let ageStorageKey: String = {
    #if DEBUG && targetEnvironment(simulator)
    let arguments = ProcessInfo.processInfo.arguments
    if arguments.contains("-uiTestTeenAge") { return "lastKnownMinorAgeBand.fixture.teen" }
    if arguments.contains("-uiTestNoAgeRequirement") { return "lastKnownMinorAgeBand.fixture.notRequired" }
    if OfflineAudioExport.listeningFixture { return "lastKnownMinorAgeBand.fixture.listening" }
    #endif
    return "lastKnownMinorAgeBand"
}()

struct AgeAccessView<Content: View>: View {
    let model: AppModel
    let check: @MainActor () async -> AgeAccess
    @ViewBuilder let content: () -> Content
    @Environment(\.scenePhase) private var scenePhase
    @State private var access: AgeAccess?
    @State private var serverRestricted = false
    @State private var attempt = 0
    @State private var backgrounded = false
    @State private var checking = true
    @AppStorage(ageStorageKey) private var storedMinorBand = ""
    @State private var localAccess = LocalListeningAccess()
    @State private var localMode: LocalMode?
    @State private var recordings: [LocalRecording] = []
    @State private var libraryError = false
    @State private var managingAccount = false
    @State private var syncWarning = false

    private enum LocalMode { case savedAccount, privateDevice }
    private var rememberedBand: MinorAgeBand? { MinorAgeBand(rawValue: storedMinorBand) }
    private var permitsCloud: Bool {
        access?.cloudEligible == true && !serverRestricted && model.account?.cloudRestricted != true
    }
    private var canRecordPrivately: Bool {
        access != .under13 && rememberedBand != .under13
    }

    var body: some View {
        ZStack {
            if permitsCloud {
                content().disabled(checking).accessibilityHidden(checking)
            }
            if checking {
                JarStyle.page.ignoresSafeArea()
                ProgressView("Checking access with Apple…")
            } else if !permitsCloud && localAccess.isUnlocked(for: model.audioSessionID) {
                switch localMode {
                case .savedAccount: savedLibrary
                case .privateDevice:
                    DeviceOnlyLibraryView(model: model, lock: lockLibrary, allowRecording: canRecordPrivately)
                case nil: ScrollView { restricted }
                }
            } else if !permitsCloud {
                ScrollView { restricted }
            }
        }
        .task(id: attempt) { await checkAccess() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                lockLibrary(); backgrounded = true
            } else if phase == .active && backgrounded {
                backgrounded = false; retry()
            }
        }
        .onChange(of: model.audioSessionID) {
            lockLibrary()
            if model.account == nil { serverRestricted = false }
            if model.account?.cloudRestricted == true {
                serverRestricted = true; model.api?.accessSuspended = true
            }
        }
        .onChange(of: model.declaredLocalMinorBand) { _, band in
            guard let band else { return }
            storedMinorBand = band.rawValue
            model.cloudSignupConfirmed = false
            model.api?.accessSuspended = true
            access = band == .under13 ? .under13 : band == .teen13To15 ? .teen13To15 : .teen16To17
            lockLibrary(); checking = false
            Task { await model.api?.cancelPendingRequests() }
        }
        .onDisappear { lockLibrary() }
        .sheet(isPresented: $managingAccount, onDismiss: { retry() }) {
            RestrictedAccountControls(model: model, band: rememberedBand ?? access?.minorBand)
        }
    }

    private var restricted: some View {
        VStack(spacing: 20) {
            if access == .under13 || rememberedBand == .under13 {
                Text("Private account access").font(JarStyle.heading())
                Text("New accounts and recordings aren’t available for this age range. You can listen to existing recordings or manage an existing account.")
            } else if access?.minorBand != nil || serverRestricted || model.account?.cloudRestricted == true || rememberedBand != nil {
                Text("Private recordings on this iPhone").font(JarStyle.heading())
                Text("Record and listen on this device without an online account. Sync, AI, public sharing and purchases are paused.")
            } else if access == .unsupported {
                Text("Age check unavailable on this iOS version").font(JarStyle.heading())
                Text("You can keep private recordings here. Online features stay paused until access can be checked.")
            } else if access == .declined {
                Text("Age range not shared").font(JarStyle.heading())
                Text("You can use your private recordings. Online features stay paused.")
            } else {
                Text("Couldn’t check access").font(JarStyle.heading())
                Text("Online features stay paused. Try again when the age service is available.")
            }
            if syncWarning { Text("Your account’s access status could not be updated. Online access on this iPhone stays paused. Try again when connected.") }
            Button(canRecordPrivately ? "Use private recordings on this iPhone" : "Open existing private recordings") { unlock(.privateDevice) }
                .buttonStyle(JarActionStyle(primary: true)).disabled(localAccess.authenticating)
            if model.hasSavedListeningSession {
                Button("Listen on this iPhone") { unlock(.savedAccount) }
                    .buttonStyle(JarActionStyle(primary: false)).disabled(localAccess.authenticating)
            }
            if localAccess.failed { Text("Couldn’t unlock recordings. Try again with Face ID, Touch ID or your device passcode.") }
            Button("Manage existing account") { managingAccount = true }.buttonStyle(JarActionStyle(primary: false))
            Button("Check again", action: retry).buttonStyle(JarActionStyle(primary: false))
            Link("Privacy policy", destination: URL(string: "https://thoughtjar.app/privacy")!)
            Link("Contact support", destination: URL(string: "https://thoughtjar.app/support")!)
            Link("Manage subscription", destination: URL(string: "https://apps.apple.com/account/subscriptions")!)
        }
        .multilineTextAlignment(.center).font(JarStyle.body()).tint(JarStyle.link).padding(24)
    }

    private func unlock(_ mode: LocalMode) {
        let session = model.audioSessionID
        Task {
            guard !checking, !backgrounded, !permitsCloud, session == model.audioSessionID else { return }
            guard mode == .privateDevice || model.hasSavedListeningSession else { return }
            await localAccess.unlock(session: session) { context in
                #if DEBUG && targetEnvironment(simulator)
                if model.server == "https://export.invalid", OfflineAudioExport.listeningFixture { return true }
                if ProcessInfo.processInfo.arguments.contains("-uiTestTeenAge") { return true }
                #endif
                return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock private recordings saved on this iPhone.")
            }
            guard localAccess.isUnlocked(for: session), session == model.audioSessionID, !checking, !backgrounded, !permitsCloud else { return }
            guard mode == .privateDevice || model.hasSavedListeningSession else { localAccess.lock(); return }
            localMode = mode
            if mode == .savedAccount { loadRecordings() }
        }
    }

    private var savedLibrary: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    Text("Only recordings saved on this iPhone are available. Sync is paused.")
                    if libraryError { Text("Couldn’t read your recordings. Lock the library and try again.") }
                    else if recordings.isEmpty { Text("No recordings saved on this iPhone.") }
                    ForEach(recordings) { recording in
                        Text(recording.createdAt, format: .dateTime.year().month(.abbreviated).day().hour().minute().second()).font(.headline)
                        PlaybackControls(id: recording.id, model: model, durationMs: recording.durationMs) {
                            guard scenePhase == .active, !permitsCloud, !checking, localMode == .savedAccount,
                                  localAccess.isUnlocked(for: model.audioSessionID), model.hasSavedListeningSession,
                                  let file = model.playbackURL(for: recording) else { return }
                            model.playback.toggleLocal(recording.id, file: file)
                        }
                        Divider()
                    }
                }.padding()
            }.background(JarStyle.page).navigationTitle("On this iPhone")
                .toolbar { Button("Lock", action: lockLibrary) }
        }
        .font(JarStyle.body()).tint(JarStyle.link)
        .opacity(scenePhase == .active ? 1 : 0).accessibilityHidden(scenePhase != .active)
    }

    private func loadRecordings() {
        guard let store = model.store, let account = model.account else { return }
        do {
            recordings = try store.recordings(ownerID: account.id, server: model.server).filter {
                guard let file = model.playbackURL(for: $0) else { return false }
                return FileManager.default.isReadableFile(atPath: file.path)
            }
        } catch { libraryError = true }
    }

    private func lockLibrary() {
        recordings = []; libraryError = false; localMode = nil
        if localAccess.isUnlocked(for: model.audioSessionID) { model.playback.stop(clearCache: true) }
        localAccess.lock()
    }

    private func retry() {
        lockLibrary(); checking = true; model.api?.accessSuspended = true; attempt += 1
    }

    private func checkAccess() async {
        model.api?.accessSuspended = true
        let wasCloud = permitsCloud
        let result = await check()
        guard !Task.isCancelled else { return }
        // A missing signal or moving between regions must not erase prior minor knowledge.
        if let band = result.minorBand { storedMinorBand = band.rawValue }
        else if result == .adult { storedMinorBand = "" }
        model.cloudSignupConfirmed = result == .adult && rememberedBand == nil
        access = result
        syncWarning = false
        serverRestricted = model.account?.cloudRestricted == true
        if let api = model.api, model.account != nil {
            do {
                if let band = rememberedBand ?? result.minorBand {
                    await api.cancelPendingRequests()
                    try await api.reportMinorAgeBand(band)
                    serverRestricted = true
                } else {
                    #if DEBUG && targetEnvironment(simulator)
                    if OfflineAudioExport.listeningFixture { serverRestricted = false }
                    else { serverRestricted = try await api.ageRestricted() }
                    #else
                    serverRestricted = try await api.ageRestricted()
                    #endif
                }
            } catch {
                syncWarning = true
                if result.cloudEligible { access = .unavailable }
            }
        }
        if rememberedBand != nil && access?.cloudEligible == true { access = .accountRestricted }
        guard !Task.isCancelled else { return }
        checking = false
        if permitsCloud {
            model.api?.accessSuspended = false
            if wasCloud { await model.refresh(); await model.sync() }
        } else {
            model.recorder?.stop(); model.playback.stop(clearCache: true); model.pip.reset()
            #if LIVE_PIP
            model.pipCall.end()
            #endif
            // A suspended client still permits only the narrow account-control methods.
            await model.api?.cancelPendingRequests()
        }
    }
}

// No signup or content APIs are exposed here. Existing verified accounts can
// report their restriction, sign out, and exercise the right to delete.
private struct RestrictedAccountControls: View {
    let model: AppModel
    let band: MinorAgeBand?
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @State private var confirmDelete = false
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Online recording and AI features remain paused. This screen is only for existing account access and deletion.")
                    if let account = model.account {
                        Text(account.email)
                        SecureField("Current password", text: $password).textContentType(.password)
                        Button("Delete Account", role: .destructive) { confirmDelete = true }.disabled(password.count < 8 || model.busy)
                        Button("Sign out everywhere") { Task { password = ""; await model.logout() } }.disabled(model.busy)
                    } else {
                        TextField("Existing account email", text: $email).textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never)
                        SecureField("Password", text: $password).textContentType(.password)
                        Button("Sign in to manage account") {
                            Task {
                                defer { password = "" }
                                do { try await model.loginForAccountControl(email: email, password: password, band: band); error = nil }
                                catch { self.error = error.localizedDescription }
                            }
                        }.disabled(email.isEmpty || password.count < 8 || model.busy)
                    }
                    if let message = error ?? model.deletionError ?? model.message { Text(message).foregroundStyle(.secondary) }
                    Link("Help with existing account", destination: URL(string: "https://thoughtjar.app/support")!)
                }
            }.navigationTitle("Manage existing account").toolbar { Button("Done") { dismiss() }.disabled(model.busy) }
                .confirmationDialog("Permanently delete this account and its recordings?", isPresented: $confirmDelete) {
                    Button("Permanently Delete Account", role: .destructive) {
                        let entered = password; password = ""
                        Task { await model.deleteAccount(password: entered) }
                    }
                    Button("Cancel", role: .cancel) { password = "" }
                } message: { Text("Unsynced recordings for this account on this iPhone and online memos are removed. Private device-only recordings are separate. Apple subscriptions are canceled separately.") }
        }
    }
}
#endif
