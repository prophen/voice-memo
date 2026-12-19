import SwiftUI
import ThoughtjarCore

struct TranscriptEmailView: View {
    let memoID: UUID
    let owner: String
    let hasSummary: Bool
    let model: AppModel
    @State private var email = TranscriptEmail()
    @State private var recipient = ""
    @State private var includeSummary = false

    var body: some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 14) {
                TextField("Recipient email", text: $recipient)
                    .keyboardType(.emailAddress).textContentType(.emailAddress)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textFieldStyle(.roundedBorder).disabled(email.state != .editing)
                if hasSummary {
                    Toggle("Include summary", isOn: $includeSummary)
                        .disabled(email.state != .editing)
                }
                switch email.state {
                case .editing:
                    if !recipient.isEmpty && validatedSignInEmail(recipient) == nil {
                        Text("Enter a valid email address.").foregroundStyle(JarStyle.muted)
                    }
                    Button("Send", action: send).buttonStyle(.borderedProminent)
                        .disabled(validatedSignInEmail(recipient) == nil)
                case .sending:
                    ProgressView("Sending…")
                case .sent:
                    Label("Email sent.", systemImage: "checkmark.circle")
                    newEmail
                case .failed(let message):
                    Label(message, systemImage: "exclamationmark.circle")
                    Text("Retry uses the same request. Check with the recipient before starting a new email.")
                        .foregroundStyle(JarStyle.muted)
                    Button("Retry", action: send).buttonStyle(.bordered)
                    newEmail
                }
            }.font(JarStyle.body(15)).padding(.top, 12)
        } label: {
            Label("Email transcript", systemImage: "envelope")
                .font(JarStyle.heading(17, relativeTo: .headline)).frame(minHeight: 44)
        }.jarCard()
    }

    private var newEmail: some View {
        Button("New email") {
            recipient = ""
            includeSummary = false
            email = TranscriptEmail()
        }
    }

    private func send() {
        guard model.account?.id == owner, let api = model.api,
              let request = email.begin(to: recipient, includeSummary: hasSummary && includeSummary) else { return }
        Task {
            guard model.account?.id == owner else { return }
            do {
                try await api.emailTranscript(request, memoID: memoID)
                email.finish()
            } catch {
                guard model.account?.id == owner else { return }
                email.finish(error: error)
                model.handleAuthorization(error)
            }
        }
    }
}
