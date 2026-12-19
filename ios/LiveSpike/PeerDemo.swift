import SwiftUI
import ThoughtjarCore
import WebRTC

@main
struct PeerDemo: App {
    init() { RTCInitializeSSL() }

    var body: some Scene {
        WindowGroup { PeerScreen().tint(JarStyle.link) }
    }
}

private struct PeerScreen: View {
    @State private var call = PipCall()
    @State private var peers: LocalPeers?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let session = call.session
        VStack {
            Text("Local WebRTC peers · No audio").font(.caption)
            PipCallView(call: $call, start: { call.start(voice: "Cedar") }) {
                if let session {
                    Button("Ask about class") {
                        call.ask("When is my pottery class?", session: session)
                    }.disabled(call.muted || call.phase != .listening)
                }
            }
        }
        .background(JarStyle.page.ignoresSafeArea())
        .task(id: session) {
            guard let session, call.session == session, !Task.isCancelled else { return }
            do {
                let pair = try LocalPeers()
                peers = pair
                pair.client.receive = { [binding = $call] data in
                    binding.wrappedValue.receive(data, from: session)
                }
                pair.client.closed = { [binding = $call] in
                    binding.wrappedValue.fail("Connection lost", session: session)
                }
                try await pair.connect(voice: "cedar")
                try pair.send(SampleReply.started, on: pair.server.channel)
            } catch {
                call.fail("Could not connect local peers", session: session)
            }
        }
        .task(id: call.turns.last?.id) {
            guard let peers, let session, let turn = call.turns.last, call.phase == .thinking else { return }
            do {
                // Leave the final packet in flight after a mid-caption interruption.
                for (index, packet) in SampleReply.packets(turn: turn.id).enumerated() {
                    try await Task.sleep(for: .seconds(index < 2 ? 1 : 2))
                    try peers.send(packet, on: peers.server.channel)
                }
            } catch is CancellationError {
                return
            } catch {
                call.fail("Connection lost", session: session)
            }
        }
        .onChange(of: call.session) { old, _ in
            if old != nil {
                peers?.close()
                peers = nil
            }
        }
        .onChange(of: scenePhase) {
            if scenePhase != .active { call.end() }
        }
    }
}
