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

@available(iOS 26.2, *)
struct AgeAccessView<Content: View>: View {
    let model: AppModel
    @ViewBuilder let content: () -> Content
    @Environment(\.requestAgeRange) private var requestAgeRange
    @Environment(\.scenePhase) private var scenePhase
    @State private var access: AgeAccess?
    @State private var attempt = 0
    @State private var backgrounded = false
    @State private var checking = true
    @AppStorage("localListeningRestricted") private var restrictedPreviously = false
    @State private var localAccess = LocalListeningAccess()
    @State private var recordings: [LocalRecording] = []
    @State private var libraryError = false

    var body: some View {
        ZStack {
            if access == .allowed {
                content()
                    .disabled(checking)
                    .accessibilityHidden(checking)
            }
            if checking {
                JarStyle.page.ignoresSafeArea()
                ProgressView("Checking access with Apple…")
            } else if access == .unavailable, localAccess.isUnlocked(for: model.audioSessionID) {
                localLibrary
                    .opacity(scenePhase == .active ? 1 : 0)
                    .accessibilityHidden(scenePhase != .active)
            } else if access != .allowed {
                ScrollView { restricted }
            }
        }
        .task(id: attempt) { await checkAccess() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                lockLibrary()
                backgrounded = true
            } else if phase == .active && backgrounded {
                backgrounded = false
                retry()
            }
        }
        .onChange(of: model.audioSessionID) { lockLibrary() }
        .onDisappear { lockLibrary() }
    }

    private var restricted: some View {
        VStack(spacing: 20) {
            if access == .needsAdult {
                Text("Adult access required").font(JarStyle.heading())
                Text("Thoughtjar currently requires an age range of 18 or older where Apple requires age sharing.")
            } else if access == .declined {
                Text("Age sharing required").font(JarStyle.heading())
                Text("Share your age range with Thoughtjar to check access.")
            } else {
                Text("Couldn’t check access").font(JarStyle.heading())
                Text("Check your connection and Apple Account settings, then try again.")
                if access == .unavailable, !restrictedPreviously, model.hasSavedListeningSession {
                    Button("Listen on this iPhone") {
                        let session = model.audioSessionID
                        Task {
                            guard !checking, !backgrounded, access == .unavailable,
                                  session == model.audioSessionID, model.hasSavedListeningSession else { return }
                            await localAccess.unlock(session: session) { context in
                                #if DEBUG && targetEnvironment(simulator)
                                if model.server == "https://export.invalid", OfflineAudioExport.listeningFixture { return true }
                                #endif
                                return try await context.evaluatePolicy(
                                    .deviceOwnerAuthentication,
                                    localizedReason: "Listen to recordings saved on this iPhone."
                                )
                            }
                            guard localAccess.isUnlocked(for: session), session == model.audioSessionID else { return }
                            guard model.hasSavedListeningSession else {
                                localAccess.lock()
                                return
                            }
                            loadRecordings()
                        }
                    }
                    .buttonStyle(JarActionStyle(primary: false))
                    .disabled(localAccess.authenticating)
                    if localAccess.failed {
                        Text("Couldn’t unlock recordings. Try again with Face ID, Touch ID or your device passcode.")
                    }
                }
            }
            Button("Check again", action: retry).buttonStyle(JarActionStyle(primary: true))
            Link("Privacy policy", destination: URL(string: "https://thoughtjar.app/privacy")!)
            Link("Contact support", destination: URL(string: "https://thoughtjar.app/support")!)
            Link("Manage subscription", destination: URL(string: "https://apps.apple.com/account/subscriptions")!)
        }
        .multilineTextAlignment(.center)
        .font(JarStyle.body())
        .tint(JarStyle.link)
        .padding(24)
    }

    private var localLibrary: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    Text("Only recordings saved on this iPhone are available. Sync is paused.")
                    if libraryError {
                        Text("Couldn’t read your recordings. Lock the library and try again.")
                    } else if recordings.isEmpty {
                        Text("No recordings saved on this iPhone.")
                    }
                    ForEach(recordings) { recording in
                        Text(recording.createdAt, format: .dateTime.year().month(.abbreviated).day().hour().minute().second())
                            .font(.headline)
                        PlaybackControls(id: recording.id, model: model, durationMs: recording.durationMs) {
                            guard scenePhase == .active, access == .unavailable, !checking,
                                  localAccess.isUnlocked(for: model.audioSessionID),
                                  model.hasSavedListeningSession,
                                  let file = model.playbackURL(for: recording) else { return }
                            model.playback.toggleLocal(recording.id, file: file)
                        }
                        Divider()
                    }
                }
                .padding()
            }
            .background(JarStyle.page)
            .navigationTitle("On this iPhone")
            .toolbar { Button("Lock", action: lockLibrary) }
        }
        .font(JarStyle.body())
        .tint(JarStyle.link)
    }

    private func loadRecordings() {
        guard let store = model.store, let account = model.account else { return }
        do {
            recordings = try store.recordings(ownerID: account.id, server: model.server).filter {
                guard let file = model.playbackURL(for: $0) else { return false }
                return FileManager.default.isReadableFile(atPath: file.path)
            }
        } catch {
            libraryError = true
        }
    }

    private func lockLibrary() {
        recordings = []
        libraryError = false
        if localAccess.isUnlocked(for: model.audioSessionID) {
            model.playback.stop(clearCache: true)
        }
        localAccess.lock()
    }

    private func retry() {
        lockLibrary()
        checking = true
        model.api?.accessSuspended = true
        attempt += 1
    }

    private func checkAccess() async {
        model.api?.accessSuspended = true
        let result = await AgeAccess.evaluate {
            #if DEBUG && targetEnvironment(simulator)
            if OfflineAudioExport.listeningFixture { throw URLError(.notConnectedToInternet) }
            if ProcessInfo.processInfo.arguments.contains("-uiTestNoAgeRequirement") {
                return false
            }
            #endif
            let service = AgeRangeService.shared
            if #available(iOS 26.4, *) {
                let features = try await service.requiredRegulatoryFeatures
                return features.contains(.declaredAgeRangeRequired)
            }
            return try await service.isEligibleForAgeFeatures
        } requestLowerBound: {
            try Task.checkCancellation()
            do {
                let response = try await requestAgeRange(ageGates: 13, 16, 18)
                guard case .sharing(let range) = response else { throw AgeAccess.SharingError.declined }
                return range.lowerBound
            } catch is CancellationError {
                throw AgeAccess.SharingError.declined
            }
        }
        guard !Task.isCancelled else { return }
        let resuming = access == .allowed
        // A failed retry cannot override a known restriction or a declined request.
        if result != .unavailable { restrictedPreviously = result != .allowed }
        access = result
        checking = false
        if result == .allowed {
            model.api?.accessSuspended = false
            // ContentView runs its own initial refresh on first appearance.
            if resuming {
                await model.refresh()
                await model.sync()
            }
        } else if resuming {
            model.recorder?.stop()
            model.playback.stop(clearCache: true)
            model.pip.reset()
            #if LIVE_PIP
            model.pipCall.end()
            #endif
            await model.api?.cancelPendingRequests()
        }
    }
}
#endif
