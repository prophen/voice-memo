import SwiftUI
import ThoughtjarCore

@main
struct SampleHost: App {
    private let playback = MemoPlayback()
    private let call: PipCall

    init() {
        var call = PipCall()
        if ProcessInfo.processInfo.arguments.contains("-minimizedCall") {
            call.start(voice: "marin")
            if let session = call.session {
                call.connected(session)
                call.minimized = true
            }
        }
        self.call = call
    }

    var body: some Scene {
        WindowGroup {
            SampleMemoView(playback: playback, callActive: call.minimized && call.phase == .listening)
        }
    }
}
