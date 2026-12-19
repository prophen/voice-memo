#if DEBUG && LOCAL_PIP
import SwiftUI
import ThoughtjarCore

struct LocalCallEntry: View {
    let local: PipCallController
    @State private var showing = false
    @State private var selected: LocalMemo?

    var body: some View {
        VStack(alignment: .leading) {
            if local.live?.call.minimized == true {
                PipCallView(local: local, openSource: { _ in }) { EmptyView() }
            } else {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Ask Pip").font(JarStyle.heading())
                    Text("Local practice · Sample memos only. No microphone or spoken audio.")
                    Button { showing = true } label: {
                        Label("Talk to Pip", systemImage: "phone.fill").foregroundStyle(JarStyle.page)
                    }.buttonStyle(.borderedProminent).controlSize(.large)
                }.jarCard()
            }
        }
        .onChange(of: local.live?.call.minimized) { _, minimized in
            if let minimized { showing = !minimized }
        }
        .fullScreenCover(isPresented: $showing) {
            LocalCallScreen(local: local).interactiveDismissDisabled()
        }
        Text("Sample memos").font(JarStyle.heading())
        ForEach(LocalMemo.library) { memo in
            Button { selected = memo } label: {
                VStack(alignment: .leading, spacing: 8) {
                    Label(memo.title, systemImage: "doc.text").font(.headline)
                    Text(memo.transcript).foregroundStyle(JarStyle.ink)
                }.multilineTextAlignment(.leading).jarCard()
            }.accessibilityLabel(memo.title)
        }
        .sheet(item: $selected) { LocalMemoDetail(memo: $0) }
    }
}

private struct LocalMemoDetail: View {
    let memo: LocalMemo
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Text(memo.transcript).jarCard().padding()
                .navigationTitle(memo.title)
                .toolbar { Button("Close memo") { dismiss() } }
        }
        .presentationDetents([.medium])
    }
}

private struct LocalCallScreen: View {
    @Bindable var local: PipCallController
    @State private var source: LocalMemo?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack {
            HStack {
                Text("Local practice · No audio").font(.caption)
                Spacer()
                Button("Done") { local.end(); dismiss() }
            }.padding(.horizontal)
            PipCallView(local: local, openSource: { citation in
                source = LocalMemo.library.first { $0.id == citation.id }
            }) {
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
        .sheet(item: $source) { LocalMemoDetail(memo: $0) }
        .onChange(of: local.live?.call.session) { source = nil }
    }
}
#endif
