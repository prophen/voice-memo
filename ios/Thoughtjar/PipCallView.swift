import SwiftUI
import ThoughtjarCore

struct PipCallView<Controls: View>: View {
    @Binding var call: PipCall
    let start: () -> Void
    @ViewBuilder let controls: () -> Controls
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var status: String {
        switch call.phase {
        case .connecting: "Connecting…"
        case .listening: call.muted ? "Muted" : "Listening"
        case .thinking: "Checking your memos…"
        case .speaking: "Pip is speaking"
        case .failed(let reason): reason
        case .ended: "Call ended"
        }
    }

    var body: some View {
        VStack(spacing: 16) {
            if call.minimized {
                HStack {
                    Button { call.minimized = false } label: {
                        Label("Reopen Pip · " + status, systemImage: "chevron.up")
                    }
                    Spacer()
                    end
                }.jarCard()
            } else {
                HStack {
                    Text("Talk to Pip").font(JarStyle.heading())
                    Spacer()
                    if call.session != nil {
                        Button { call.minimized = true } label: {
                            Label("Minimize", systemImage: "chevron.down").labelStyle(.iconOnly)
                                .frame(width: 44, height: 44)
                        }
                    }
                }
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 14) {
                            ForEach(call.turns) { turn in
                                VStack(alignment: .leading, spacing: 8) {
                                    Text("You").font(.headline)
                                    Text(turn.question)
                                    if turn.lookupFailed {
                                        Text("Pip couldn’t check your memos. Ask again.").foregroundStyle(JarStyle.muted)
                                    } else if !turn.caption.isEmpty {
                                        Text("Pip").font(.headline)
                                        Text(turn.caption)
                                        ForEach(turn.sources) { source in
                                            Label(source.title, systemImage: "quote.opening").font(.headline)
                                            Text(source.quote).foregroundStyle(JarStyle.muted)
                                        }
                                    }
                                }.foregroundStyle(JarStyle.ink).jarCard()
                            }
                            Image("Firefly").resizable().scaledToFit().frame(height: 64).accessibilityHidden(true)
                            if let voice = call.voice {
                                HStack {
                                    Image(systemName: "waveform")
                                        .symbolEffect(.variableColor.iterative, isActive: !reduceMotion && call.phase == .speaking)
                                    Text(voice)
                                }.foregroundStyle(JarStyle.muted)
                            }
                            Text(status).font(JarStyle.heading(21)).id("status")
                        }
                    }
                    .onChange(of: call.turns.last?.id, initial: true) { proxy.scrollTo("status", anchor: .bottom) }
                    .onChange(of: call.turns.last?.caption) { proxy.scrollTo("status", anchor: .bottom) }
                }
                controls()
                if call.phase == .thinking || call.phase == .speaking {
                    Button("Interrupt Pip") { call.interrupt() }
                }
                HStack {
                    if call.session != nil {
                        Button { call.toggleMute() } label: {
                            Label(call.muted ? "Unmute" : "Mute", systemImage: call.muted ? "mic.slash" : "mic")
                        }.buttonStyle(.bordered)
                        end
                    } else {
                        Button(call.phase == .ended ? "Start call" : "Retry", action: start)
                            .buttonStyle(.borderedProminent)
                    }
                }.controlSize(.large)
            }
        }.padding()
    }

    private var end: some View {
        Button(role: .destructive) { call.end() } label: {
            Label("End", systemImage: "phone.down.fill")
        }.buttonStyle(.borderedProminent).tint(.red)
    }
}

#if DEBUG
struct SimulatedPipCall: View {
    @State private var call = PipCall()
    @State private var voice = "Marin"
    @Environment(\.scenePhase) private var scenePhase

    private enum Sample: String {
        case first = "When is my pottery class?"
        case correction = "Actually, where is it?"
        case missing = "What should I bring?"

        var result: PipAnswer? {
            guard self != .missing else { return nil }
            let answer = self == .first ? "Your pottery class starts Saturday at ten." : "It’s at the studio on Maple Street."
            return try? JSONDecoder().decode(PipAnswer.self, from: Data("""
            {"answer":"\(answer)","sources":[{"id":"sample","title":"Weekend plans","quote":"Saturday at ten, pottery at the studio on Maple Street.","createdAt":"2026-01-01T00:00:00Z"}]}
            """.utf8))
        }
    }

    var body: some View {
        let session = call.session
        let turn = call.phase == .thinking || call.phase == .speaking ? call.turns.last : nil
        VStack {
            Text("Local simulation · No audio").font(.caption)
            if call.minimized {
                Spacer()
                Text("Thoughtjar").font(JarStyle.heading())
                Spacer()
            }
            PipCallView(call: $call, start: { call.start(voice: voice) }) {
                if let session {
                    HStack {
                        Menu("Simulate speech") {
                            Button("Ask about class") { call.ask(Sample.first.rawValue, session: session) }
                            Button("Correct question") { call.ask(Sample.correction.rawValue, session: session) }
                            Button("Failed lookup") { call.ask(Sample.missing.rawValue, session: session) }
                        }.disabled(call.muted || call.phase == .connecting)
                        Spacer()
                        Button("Go offline") { call.fail("Connection lost", session: session) }
                    }
                }
                Picker("Next call voice", selection: $voice) {
                    Text("Marin").tag("Marin")
                    Text("Cedar").tag("Cedar")
                }.pickerStyle(.segmented)
                if let current = call.voice, current != voice {
                    Text("Voice changes on the next call").font(.caption)
                }
            }
        }
        .background(JarStyle.page.ignoresSafeArea())
        .task(id: session) {
            guard let session, call.phase == .connecting else { return }
            do {
                try await Task.sleep(for: .seconds(1))
                call.connected(session)
            } catch { return }
        }
        .task(id: turn?.id) {
            guard let turn, call.phase == .thinking else { return }
            do {
                try await Task.sleep(for: .seconds(3))
                let answer = Sample(rawValue: turn.question)?.result
                call.resolved(answer, turn: turn.id)
                guard let answer else { return }
                let words = answer.answer.split(separator: " ")
                for count in 1...words.count {
                    try await Task.sleep(for: .milliseconds(550))
                    call.caption(words.prefix(count).joined(separator: " "), turn: turn.id, finished: count == words.count)
                }
            } catch { return }
        }
        .onChange(of: scenePhase) {
            if scenePhase != .active { call.end() }
        }
    }
}
#endif
