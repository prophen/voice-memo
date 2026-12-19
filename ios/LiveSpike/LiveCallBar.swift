import SwiftUI
import ThoughtjarCore

struct LiveCallBar: View {
    let model: AppModel
    @State private var showing = false
    @State private var source: PipAnswer.Source?
    @AppStorage("thoughtjar.pipVoice") private var voice = PipVoice.marin
    private var controller: PipCallController { model.pipCall }

    var body: some View {
        VStack {
            if controller.live?.call.minimized == true {
                PipCallView(local: controller, openSource: { _ in }) { EmptyView() }
            } else {
                Button {
                    controller.voice = voice
                    showing = true
                } label: {
                    Label("Talk to Pip", systemImage: "phone.fill")
                        .frame(maxWidth: .infinity, minHeight: 44)
                }.disabled(model.audioBlocked)
                if let failure = controller.failure { Text(failure).font(.caption) }
            }
        }
        .background(.regularMaterial)
        .onChange(of: controller.live?.call.minimized) { _, minimized in
            if let minimized { showing = !minimized }
        }
        .fullScreenCover(isPresented: $showing) {
            VStack {
                HStack {
                    Text("Live · AI voice").font(.caption)
                    Spacer()
                    Button("Done") { controller.end(); showing = false }
                }.padding(.horizontal)
                if controller.active && controller.live == nil {
                    ProgressView("Preparing microphone…")
                } else {
                    PipCallView(local: controller, openSource: { source = $0 }) {
                        if controller.live == nil {
                            if let failure = controller.failure { Text(failure) }
                            Text("Starting sends live microphone audio to Pip. Leaving the app ends the call.")
                                .font(.callout)
                            Picker("Pip’s voice", selection: $voice) {
                                ForEach(PipVoice.allCases, id: \.self) { option in
                                    Text(option.rawValue.capitalized).tag(option)
                                }
                            }.pickerStyle(.segmented)
                                .onChange(of: voice) { controller.voice = voice }
                        }
                    }
                }
            }
            .background(JarStyle.page.ignoresSafeArea())
            .interactiveDismissDisabled()
            .sheet(item: $source) { citation in
                if let owner = model.account?.id {
                    NavigationStack {
                        PipSourceView(model: model, owner: owner, source: citation)
                            .toolbar { Button("Close memo") { source = nil } }
                    }
                }
            }
            .onChange(of: controller.live?.call.session) { source = nil }
        }
    }
}
