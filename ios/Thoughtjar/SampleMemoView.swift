import SwiftUI
import ThoughtjarCore

struct SampleMemoView: View {
    let playback: MemoPlayback
    let callActive: Bool
    @Environment(\.dismiss) private var dismiss
    private var selected: Bool { playback.item == .sample }
    private var elapsed: Double { selected ? playback.elapsed : 0 }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("This example is built into the app. Nothing is uploaded or added to your jar.")
                        .foregroundStyle(JarStyle.muted)
                    if let sample = SampleMemo.bundled {
                        Text(sample.title).font(JarStyle.heading(24))
                        if callActive {
                            Text("End your Pip call to play audio.")
                        } else {
                            controls(sample)
                        }
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Example summary").font(.headline)
                            Text(sample.summary)
                            Text("“\(sample.pullQuote)”").italic().foregroundStyle(JarStyle.quoteText)
                                .padding().background(JarStyle.quoteFill, in: RoundedRectangle(cornerRadius: 8))
                            Text("Tags: \(sample.tags.joined(separator: ", "))")
                            Text("Mood: \(sample.mood) · Energy: \(sample.energy)")
                        }.jarCard()
                        transcript(sample)
                    } else {
                        Text("This sample memo is unavailable.")
                    }
                }.padding()
            }
            .background(JarStyle.page).foregroundStyle(JarStyle.ink)
            .navigationTitle("Sample memo").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .onDisappear { if selected { playback.stop() } }
    }

    private func controls(_ sample: SampleMemo) -> some View {
        let playing = selected && playback.playing
        let loaded = selected && playback.duration > 0
        let duration = loaded ? playback.duration : Double(sample.durationMs) / 1000
        return VStack(alignment: .leading) {
            HStack {
                Button(action: playback.toggleSample) {
                    Label(playing ? "Pause sample" : "Play sample", systemImage: playing ? "pause.fill" : "play.fill")
                }.buttonStyle(.bordered).disabled(selected && playback.loading)
                Spacer()
                Text("\(Int(elapsed.rounded())) / \(Int(duration.rounded())) s").monospacedDigit()
            }
            Slider(value: Binding(get: { elapsed }, set: { playback.seek($0) }), in: 0...max(1, duration))
                .accessibilityLabel("Sample position").disabled(!loaded)
            if selected, let error = playback.error {
                Text(error).font(.callout)
            }
        }
    }

    private func transcript(_ sample: SampleMemo) -> some View {
        let current = sample.currentLine(at: elapsed)?.start
        return VStack(alignment: .leading, spacing: 8) {
            Text("Transcript").font(.headline)
            ForEach(sample.lines, id: \.start) { line in
                Text(line.text).fontWeight(current == line.start ? .bold : .regular)
            }
        }.jarCard()
    }
}
