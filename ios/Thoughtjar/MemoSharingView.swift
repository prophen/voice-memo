import SwiftUI
import ThoughtjarCore

struct MemoSharingView: View {
    let id: UUID
    let model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State private var preview: MemoPreview?
    @State private var link: URL?
    @State private var updating = false
    @State private var confirmingRevoke = false
    @State private var notice: String?
    @State private var failure: String?
    @State private var loadID = UUID()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if updating {
                    ProgressView("Updating public link…")
                } else if let failure {
                    Text(failure)
                    Button("Check link status") { Task { await load() } }
                } else if preview != nil || link != nil {
                    if let notice { Text(notice).font(.headline) }
                    if let link {
                        VStack(alignment: .leading, spacing: 12) {
                            Label("Public link active", systemImage: "globe").font(.headline)
                            Text(link.absoluteString).textSelection(.enabled)
                            ShareLink(item: link) { Label("Share link", systemImage: "square.and.arrow.up") }
                            Link(destination: link) { Label("Open link", systemImage: "safari") }
                            Button("Revoke link", role: .destructive) { confirmingRevoke = true }
                        }.buttonStyle(.bordered).jarCard()
                    }
                    Text("Anyone with the link can read and forward this text until you revoke it. Audio, tags, mood, energy and saved drafts stay private.")
                    if let preview {
                        VStack(alignment: .leading, spacing: 12) {
                            Text(verbatim: preview.title).font(JarStyle.heading(24))
                            Text("Summary").font(.headline)
                            Text(verbatim: preview.summary)
                            if let quote = preview.quote, !quote.isEmpty {
                                Text(verbatim: "“\(quote)”").italic()
                            }
                            Text("Transcript").font(.headline)
                            Text(verbatim: preview.transcript)
                        }.textSelection(.enabled).jarCard()
                        if link == nil {
                            Button("Create public link") { Task { await change(enabled: true) } }
                                .buttonStyle(JarActionStyle(primary: true))
                        }
                    } else {
                        Text("Preview unavailable. You can still revoke this link.")
                    }
                } else {
                    ProgressView("Checking link status…")
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
        .id(link)
        .background(JarStyle.page).foregroundStyle(JarStyle.ink)
        .navigationTitle("Public link").navigationBarTitleDisplayMode(.inline)
        .task(id: scenePhase) { if scenePhase == .active { await load() } }
        .refreshable { await load() }
        .onChange(of: model.account?.id) { _, _ in dismiss() }
        .confirmationDialog("Revoke this public link?", isPresented: $confirmingRevoke, titleVisibility: .visible) {
            Button("Revoke link", role: .destructive) { Task { await change(enabled: false) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The link will stop working for everyone. Copies already saved won’t be removed.")
        }
    }

    private func load() async {
        guard !updating, let api = model.api, let owner = model.account?.id else { return }
        let request = UUID()
        loadID = request
        preview = nil; link = nil; notice = nil; failure = nil
        do {
            let memo = try await api.memo(id: id)
            guard !Task.isCancelled, loadID == request, owner == model.account?.id else { return }
            guard UUID(uuidString: memo.id) == id else { throw URLError(.badServerResponse) }
            link = try api.publicLink(token: memo.shareToken)
            if link == nil { preview = try MemoPreview(memo) }
            else { preview = try? MemoPreview(memo) }
        } catch {
            guard !Task.isCancelled, loadID == request, owner == model.account?.id else { return }
            model.handleAuthorization(error)
            failure = "Couldn’t check sharing. \(error.localizedDescription)"
        }
    }

    private func change(enabled: Bool) async {
        guard !updating, failure == nil, let api = model.api, let owner = model.account?.id,
              (enabled ? (preview != nil && link == nil) : link != nil) else { return }
        loadID = UUID()
        updating = true
        defer { updating = false }
        do {
            let updated = try await api.setSharing(id: id, enabled: enabled)
            guard owner == model.account?.id else { return }
            link = updated
            notice = enabled ? nil : "Link revoked. The old link no longer works."
            if preview == nil { failure = "Link revoked. Reload to preview this memo." }
        } catch {
            guard owner == model.account?.id else { return }
            model.handleAuthorization(error)
            failure = "Couldn’t confirm the change. Check link status before trying again. \(error.localizedDescription)"
        }
    }
}
