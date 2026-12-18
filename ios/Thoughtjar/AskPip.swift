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
        .disabled(model.account == nil || model.recorder?.isRecording == true)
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
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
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
            .background(JarStyle.page)
            .safeAreaInset(edge: .bottom) { composer }
            .foregroundStyle(JarStyle.ink)
            .navigationTitle("Ask Pip").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("New conversation", systemImage: "square.and.pencil") { chat.reset() }
                }
            }
        }
    }

    private func exchangeCard(_ exchange: PipConversation.Exchange) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(exchange.question).font(JarStyle.heading(19, relativeTo: .headline))
            Text(exchange.response.answer).textSelection(.enabled)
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
            HStack {
                TextField("Ask Pip", text: $chat.draft, axis: .vertical)
                    .lineLimit(1...5).textFieldStyle(.roundedBorder).disabled(chat.isAsking)
                Button {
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

private struct PipSourceView: View {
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
                if (error as? APIError)?.status == 404 { model.pip.reset() }
                model.handleAuthorization(error)
                failure = error.localizedDescription
            }
        }
    }
}
