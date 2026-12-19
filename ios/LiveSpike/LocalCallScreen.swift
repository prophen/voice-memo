#if DEBUG && LOCAL_PIP
import SwiftUI
import ThoughtjarCore

struct LocalCallEntry: View {
    let local: LocalCall
    @State private var showing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Ask Pip").font(JarStyle.heading())
            Text("Local practice · Sample memos only. No microphone or spoken audio.")
            Button { showing = true } label: {
                Label("Talk to Pip", systemImage: "phone.fill").foregroundStyle(JarStyle.page)
            }.buttonStyle(.borderedProminent).controlSize(.large)
        }.jarCard()
        .fullScreenCover(isPresented: $showing) { LocalCallScreen(local: local) }
        Text("Sample memos").font(JarStyle.heading())
        ForEach(LocalMemo.library, id: \.id) { memo in
            Text(memo.transcript).jarCard()
        }
    }
}

private struct LocalCallScreen: View {
    @Bindable var local: LocalCall
    @State private var source: PipAnswer.Source?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack {
            HStack {
                Text("Local practice · No audio").font(.caption)
                Spacer()
                Button("Done") { local.end(); dismiss() }
            }.padding(.horizontal)
            PipCallView(local: local, openSource: { source = $0 }) {
                if let live = local.live {
                    Text("Simulate speech").font(.caption)
                    HStack {
                        Button("Pottery") { local.ask("When is pottery class?") }
                        Button("Choir") { local.ask("When is choir rehearsal?") }
                        Button("Where?") { local.ask("Where is it?") }
                            .disabled(live.call.turns.last?.sources.isEmpty != false)
                    }.buttonStyle(.bordered)
                        .disabled(live.call.muted || live.call.phase != .listening)
                } else {
                    if let failure = local.failure { Text(failure) }
                    Picker("Voice", selection: $local.voice) {
                        Text("Marin").tag(PipVoice.marin)
                        Text("Cedar").tag(PipVoice.cedar)
                    }.pickerStyle(.segmented)
                }
            }
        }
        .background(JarStyle.page.ignoresSafeArea())
        .sheet(item: $source) { citation in
            if let memo = LocalMemo.library.first(where: { $0.id == citation.id }) {
                NavigationStack {
                    Text(memo.transcript).jarCard().padding()
                        .navigationTitle(memo.title)
                        .toolbar { Button("Close memo") { source = nil } }
                }.presentationDetents([.medium])
            }
        }
        .onChange(of: scenePhase) {
            if scenePhase != .active { source = nil }
            local.sceneChanged(scenePhase)
        }
        .onChange(of: local.live?.call.session) { source = nil }
        .onDisappear { local.end() }
    }
}
#endif
