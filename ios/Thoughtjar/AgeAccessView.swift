#if !LOCAL_UPLOAD && !LOCAL_PIP
@preconcurrency import DeclaredAgeRange
import SwiftUI
import ThoughtjarCore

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
            } else if access != .allowed {
                restricted
            }
        }
        .task(id: attempt) { await checkAccess() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                backgrounded = true
            } else if phase == .active && backgrounded {
                backgrounded = false
                retry()
            }
        }
    }

    private var restricted: some View {
        VStack(spacing: 20) {
            if access == .needsAdult {
                Text("Adult access required").font(JarStyle.heading())
                Text("Thoughtjar currently requires an age range of 18 or older where Apple requires age sharing.")
            } else {
                Text("Couldn’t check access").font(JarStyle.heading())
                Text("Check your connection and Apple Account settings, then try again.")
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

    private func retry() {
        checking = true
        model.api?.accessSuspended = true
        attempt += 1
    }

    private func checkAccess() async {
        model.api?.accessSuspended = true
        let result = await AgeAccess.evaluate {
            #if DEBUG && targetEnvironment(simulator)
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
            let response = try await requestAgeRange(ageGates: 13, 16, 18)
            guard case .sharing(let range) = response else { throw CancellationError() }
            return range.lowerBound
        }
        guard !Task.isCancelled else { return }
        let resuming = access == .allowed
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
