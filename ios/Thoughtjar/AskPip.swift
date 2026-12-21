import SwiftUI
import ThoughtjarCore

struct AskPipButton: View {
    let model: AppModel
    @State private var presented = false

    var body: some View {
        Button { presented = true } label: {
            Label("Ask Pip", systemImage: "bubble.left.and.text.bubble.right")
                .font(JarStyle.heading(17, relativeTo: .headline))
                .padding(.horizontal, 16).frame(minHeight: 44)
                .background(JarStyle.chip, in: Capsule())
        }
        .disabled(model.account == nil || model.audioBlocked)
        .onChange(of: model.account?.id) { presented = false }
        .sheet(isPresented: $presented) {
            if let owner = model.account?.id {
                AskPipSheet(model: model, owner: owner, chat: model.pip)
            }
        }
    }
}

private struct AskPipSheet: View {
    let model: AppModel
    let owner: String
    @Bindable var chat: PipConversation
    @FocusState private var questionFocused: Bool
    @AppStorage("thoughtjar.pipVoice") private var voice = PipVoice.marin
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        voiceControls
                        rewindControls
                        Text("Ask about any of your processed memos.")
                            .foregroundStyle(JarStyle.muted)
                        if chat.exchanges.isEmpty {
                            Button("What did I talk about in my latest memo?") {
                                chat.draft = "What did I talk about in my latest memo?"
                            }.disabled(chat.isAsking)
                        }
                        ForEach(chat.exchanges) { exchange in
                            exchangeCard(exchange).id(exchange.id)
                        }
                    }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: chat.exchanges.last?.id, initial: true) { _, id in
                    if let id { proxy.scrollTo(id, anchor: .top) }
                }
            }
            .onAppear {
                questionFocused = false
                chat.updateDay()
            }
            .onDisappear {
                questionFocused = false
                model.playback.stopPip()
            }
            .onChange(of: voice) { model.playback.stopPip() }
            .onChange(of: chat.rewind?.id) { old, _ in
                if let old, model.playback.item == .speech(old, voice) { model.playback.stopPip() }
            }
            .onChange(of: chat.exchanges.map(\.id)) { _, ids in
                if case .speech(let id, _) = model.playback.item, id != chat.rewind?.id, !ids.contains(id) {
                    model.playback.stopPip()
                }
            }
            .background(JarStyle.page)
            .safeAreaInset(edge: .bottom) { composer }
            .foregroundStyle(JarStyle.ink)
            .disabled(model.busy)
            .navigationTitle("Ask Pip").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("New conversation", systemImage: "square.and.pencil") { chat.reset() }
                }
            }
        }
    }

    private var voiceControls: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Pip’s voice is AI-generated.").font(.callout).foregroundStyle(JarStyle.muted)
            Picker("Pip’s voice", selection: $voice) {
                ForEach(PipVoice.allCases, id: \.self) { option in
                    Text(option.rawValue.capitalized).tag(option)
                }
            }.pickerStyle(.segmented)
            listen(.preview(voice), label: "Preview " + voice.rawValue.capitalized)
        }
    }

    private var rewindControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Morning Rewind", systemImage: "sunrise")
                .font(JarStyle.heading(19, relativeTo: .headline))
            if let rewind = chat.rewind { exchangeCard(rewind) }
            if let failure = chat.rewindFailure { Text(failure).font(.callout) }
            if chat.isRewinding {
                ProgressView("Looking back at yesterday…")
            } else {
                let title = chat.rewindFailure != nil ? "Try again" : chat.rewind == nil ? "Recap yesterday’s memos" : "Refresh recap"
                Button {
                    Task {
                        guard model.account?.id == owner, let api = model.api else { return }
                        do { try await chat.refreshRewind { try await api.digest($0) } }
                        catch { model.handleAuthorization(error) }
                    }
                } label: {
                    Label(title, systemImage: chat.rewind == nil ? "clock.arrow.circlepath" : "arrow.clockwise")
                        .font(JarStyle.heading(17, relativeTo: .headline))
                        .foregroundStyle(JarStyle.page)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 24)
                }
                .buttonStyle(.borderedProminent)
                .tint(JarStyle.link)
                .controlSize(.large)
                .buttonBorderShape(.roundedRectangle(radius: 14))
            }
        }
    }

    private func listen(_ item: MemoPlayback.Item, label: String, text: String? = nil) -> some View {
        let player = model.playback
        let selected = player.item == item
        let loading = selected && player.loading
        let playing = selected && player.playing
        let failed = selected && player.error != nil
        let replay = selected && player.duration > 0 && player.elapsed >= player.duration
        let title = loading ? "Cancel" : playing ? "Pause" : failed ? "Retry audio" :
            replay ? "Replay" : selected && player.elapsed > 0 ? "Resume" : label
        return VStack(alignment: .leading) {
            if selected, let error = player.error { Text(error).font(.callout) }
            Button {
                if loading { player.stop(); return }
                if playing { player.pause(); return }
                guard model.account?.id == owner, !model.audioBlocked, let api = model.api else { return }
                player.toggle(item, text: text, api: api, owner: owner) { model.handleAuthorization($0) }
            } label: {
                HStack {
                    if loading { ProgressView() }
                    else { Image(systemName: playing ? "pause.fill" : replay ? "arrow.counterclockwise" : "play.fill") }
                    Text(title)
                }.frame(minHeight: 44)
            }.disabled(!loading && !playing && model.audioBlocked)
        }
    }

    private func exchangeCard(_ exchange: PipConversation.Exchange) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(exchange.question).font(JarStyle.heading(19, relativeTo: .headline))
            Text(exchange.response.answer).textSelection(.enabled)
            listen(.speech(exchange.id, voice), label: "Listen", text: exchange.response.answer)
            ForEach(exchange.response.sources) { source in
                NavigationLink {
                    PipSourceView(model: model, owner: owner, source: source)
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        Label(source.title, systemImage: "doc.text").font(.headline)
                        Text("“\(source.quote)”").foregroundStyle(JarStyle.ink)
                        Text(memoDate(source.createdAt)?.formatted(date: .abbreviated, time: .omitted) ?? source.createdAt).font(.caption)
                    }
                    .multilineTextAlignment(.leading)
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(JarStyle.chip, in: RoundedRectangle(cornerRadius: 10))
                }
            }
        }.jarCard()
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            if chat.isAsking { ProgressView("Looking through your memos…") }
            if let failure = chat.failure { Text(failure).font(.callout) }
            if chat.tooLong { Text("Shorten your question to 2,000 characters.").font(.callout) }
            HStack(spacing: 8) {
                if questionFocused {
                    Button {
                        questionFocused = false
                    } label: {
                        Image(systemName: "keyboard.chevron.compact.down")
                            .font(.title2)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Hide keyboard")
                }
                TextField("Ask Pip", text: $chat.draft, axis: .vertical)
                    .focused($questionFocused)
                    .lineLimit(1...5).textFieldStyle(.roundedBorder).disabled(chat.isAsking)
                Button {
                    questionFocused = false
                    Task {
                        guard model.account?.id == owner, let api = model.api else { return }
                        do { try await chat.ask { try await api.ask($0) } }
                        catch { model.handleAuthorization(error) }
                    }
                } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.largeTitle)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Send question").disabled(!chat.canSend)
            }
        }.padding().background(JarStyle.panel)
    }
}

struct PipSourceView: View {
    let model: AppModel
    let owner: String
    let source: PipAnswer.Source
    @State private var memo: Memo?
    @State private var failure: String?
    @State private var attempt = 0

    var body: some View {
        Group {
            if let memo {
                MemoView(memo: memo, isPipSource: true, model: model)
            } else if let failure {
                VStack {
                    Text(failure)
                    Button("Try again") { attempt += 1 }
                }.padding()
            } else {
                ProgressView("Opening memo…")
            }
        }
        .task(id: attempt) {
            guard let api = model.api, model.account?.id == owner else { return }
            failure = nil
            do {
                guard let id = UUID(uuidString: source.id) else { throw URLError(.badServerResponse) }
                let result = try await api.memo(id: id)
                guard !Task.isCancelled, model.account?.id == owner else { return }
                memo = result
            } catch {
                guard !Task.isCancelled, model.account?.id == owner else { return }
                if (error as? APIError)?.status == 404 { model.pip.sourceDeleted(source.id) }
                model.handleAuthorization(error)
                failure = error.localizedDescription
            }
        }
    }
}
