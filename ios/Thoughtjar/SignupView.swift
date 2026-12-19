import SwiftUI
import ThoughtjarCore

struct SignupView: View {
    @Bindable var form: SignupForm
    let signIn: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var showPassword = false

    var body: some View {
        NavigationStack {
            Form {
                if form.step == .verified {
                    Section {
                        Text("Email verified. Sign in with your password to open your jar.")
                        Button("Continue to sign in", action: signIn)
                    }
                } else {
                    Section("Email") {
                        TextField("you@example.com", text: $form.email)
                            .textContentType(.username).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityLabel("Email")
                    }
                    if form.step == .create {
                        Section("Password · 8 to 256 characters") {
                            Group {
                                if showPassword {
                                    TextField("Password", text: $form.password)
                                } else {
                                    SecureField("Password", text: $form.password)
                                }
                            }
                            .textContentType(.newPassword)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            Toggle("Show password", isOn: $showPassword)
                        }
                    } else {
                        Section("Email verification") {
                            TextField("Six-digit code", text: $form.code)
                                .textContentType(.oneTimeCode).keyboardType(.numberPad)
                        }
                    }
                    Section {
                        if let message = form.message { Text(message) }
                        if form.step == .create {
                            submit("Create account", .create)
                        } else {
                            submit("Verify email", .verify)
                            submit("Resend code", .resend)
                        }
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollContentBackground(.hidden)
            .background(JarStyle.page)
            .navigationTitle(form.step == .create ? "Create account" : "Verify email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if form.step != .verified {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                    }
                }
            }
        }
        .disabled(form.pending != nil)
        .interactiveDismissDisabled(form.pending != nil || form.step == .verified)
    }

    private func submit(_ title: String, _ action: SignupForm.Action) -> some View {
        Button {
            Task { await form.submit(action) }
        } label: {
            HStack {
                Text(title)
                if form.pending == action { ProgressView() }
            }
        }
    }
}
