import SwiftUI
import ThoughtjarCore

struct PipCallView<Controls: View>: View {
    let call: PipCall
    private var speaking = false
    private var caption: PipLiveConversation.Caption?
    let minimize: (Bool) -> Void
    let mute, interrupt, finish: () -> Void
    let openSource: ((PipAnswer.Source) -> Void)?

    init(call: Binding<PipCall>, start: @escaping () -> Void, @ViewBuilder controls: @escaping () -> Controls) {
        self.call = call.wrappedValue
        self.start = start
        self.controls = controls
        minimize = { call.wrappedValue.minimized = $0 }
        mute = { call.wrappedValue.toggleMute() }
        interrupt = { call.wrappedValue.interrupt() }
        finish = { call.wrappedValue.end() }
        openSource = nil
    }

    #if LIVE_PIP || (DEBUG && LOCAL_PIP)
    init(local: PipCallController, openSource: @escaping (PipAnswer.Source) -> Void,
         @ViewBuilder controls: @escaping () -> Controls) {
        call = local.live?.call ?? PipCall()
        #if LIVE_PIP
        caption = local.live?.captions.last
        speaking = local.live?.isSpeaking == true
        #endif
        start = local.start
        self.controls = controls
        minimize = { local.live?.setMinimized($0) }
        mute = local.toggleMute
        interrupt = { local.live?.interrupt() }
        finish = local.end
        self.openSource = openSource
    }
    #endif
    let start: () -> Void
    @ViewBuilder let controls: () -> Controls
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var status: String {
        switch speaking ? PipCall.Phase.speaking : call.phase {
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
                    Button { minimize(false) } label: {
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
                        Button { minimize(true) } label: {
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
                                            if let openSource {
                                                Button { openSource(source) } label: {
                                                    Label(source.title, systemImage: "doc.text")
                                                }.accessibilityLabel("Open " + source.title + " for " + turn.question)
                                            } else {
                                                Label(source.title, systemImage: "quote.opening").font(.headline)
                                            }
                                            Text(source.quote).foregroundStyle(JarStyle.muted)
                                        }
                                    }
                                }.foregroundStyle(JarStyle.ink).jarCard()
                            }
                            if let caption {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(caption.isUser ? "You · live caption" : "Pip · live caption")
                                        .font(.headline)
                                    Text(caption.text)
                                }.jarCard()
                            }
                            Image("Firefly").resizable().scaledToFit().frame(height: 64).accessibilityHidden(true)
                            if let voice = call.voice {
                                HStack {
                                    Image(systemName: "waveform")
                                        .symbolEffect(.variableColor.iterative, isActive: !reduceMotion && (speaking || call.phase == .speaking))
                                    Text(voice)
                                }.foregroundStyle(JarStyle.muted)
                            }
                            Text(status).font(JarStyle.heading(21)).id("status")
                        }
                    }
                    .onChange(of: call.turns.last?.id, initial: true) { proxy.scrollTo("status", anchor: .bottom) }
                    .onChange(of: caption?.text) { proxy.scrollTo("status", anchor: .bottom) }
                    .onChange(of: call.turns.last?.caption) { proxy.scrollTo("status", anchor: .bottom) }
                }
                controls()
                if speaking || call.phase == .thinking || call.phase == .speaking {
                    Button("Interrupt Pip") { interrupt() }
                }
                HStack {
                    if call.session != nil {
                        Button { mute() } label: {
                            Label(call.muted ? "Unmute" : "Mute", systemImage: call.muted ? "mic.slash" : "mic")
                        }.buttonStyle(.bordered)
                        end
                    } else {
                        Button(call.phase == .ended ? "Start call" : "Retry", action: start)
                            .buttonStyle(.borderedProminent).foregroundStyle(JarStyle.page)
                    }
                }.controlSize(.large)
            }
        }.padding()
    }

    private var end: some View {
        Button(role: .destructive) { finish() } label: {
            Label("End", systemImage: "phone.down.fill")
        }.buttonStyle(.borderedProminent).tint(.red).foregroundStyle(.white)
    }
}

#if DEBUG
private final class SimulatedSessionProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url, url.path == "/api/mobile/v1/live",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer simulation" else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        if url.host == "offline.invalid" {
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
            return
        }
        let expired = url.host == "expired.invalid"
        let response = HTTPURLResponse(url: url, statusCode: expired ? 401 : 201, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if !expired {
            let body = #"{"session":{"id":"local"},"transport":{"sdp":"v=0 synthetic answer"}}"#
            client?.urlProtocol(self, didLoad: Data(body.utf8))
        }
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

struct SimulatedPipCall: View {
    @State private var call = PipCall()
    @State private var voice = "Marin"
    @State private var setup = Setup.success
    @Environment(\.scenePhase) private var scenePhase

    private enum Setup: String, CaseIterable {
        case success = "Signed in", signedOut = "Signed out", expired = "Expired", offline = "Offline"

        @MainActor func connect(voice: PipVoice) async throws {
            let config = URLSessionConfiguration.ephemeral
            config.protocolClasses = [SimulatedSessionProtocol.self]
            let session = URLSession(configuration: config)
            defer { session.invalidateAndCancel() }
            let host = self == .expired ? "expired" : self == .offline ? "offline" : "local"
            let api = try APIClient(baseURL: URL(string: "https://\(host).invalid")!,
                                    token: self == .signedOut ? nil : "simulation", session: session)
            api.processingAllowed = true
            try await Task.sleep(for: .seconds(1))
            _ = try await api.startPipSession(offer: "v=0 synthetic call offer", voice: voice)
        }
    }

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
                } else {
                    Picker("Simulate setup", selection: $setup) {
                        ForEach(Setup.allCases, id: \.self) { Text($0.rawValue) }
                    }.pickerStyle(.menu)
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
            guard let session, call.session == session, call.phase == .connecting,
                  let selected = call.voice, let voice = PipVoice(rawValue: selected.lowercased()) else { return }
            do {
                try await setup.connect(voice: voice)
                try Task.checkCancellation()
                call.connected(session)
            } catch {
                guard !Task.isCancelled else { return }
                call.fail((error as? APIError)?.message ?? "Connection lost", session: session)
            }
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
