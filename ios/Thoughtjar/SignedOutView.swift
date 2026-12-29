import SwiftUI
import ThoughtjarCore

struct SignedOutView: View {
    @Bindable var form: SignedOutForm
    let minorSelected: (MinorAgeBand) -> Void
    let signIn: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var showPassword = false

    private var title: String {
        switch form.step {
        case .create: "Create account"
        case .verify, .verified: "Verify email"
        case .forgot, .reset, .changed: "Reset password"
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                if form.step.finished {
                    Section {
                        Text(form.step == .changed
                             ? "Password changed. Sign in with your new password."
                             : "Email verified. Sign in with your password to open your jar.")
                        Button("Continue to sign in", action: signIn)
                    }
                } else if form.step == .create && !form.cloudAgeConfirmed {
                    Section("Age range") {
                        Text("Choose your age range to see the available recording options.")
                        Button("Under 13") { minorSelected(.under13) }
                        Button("13–15") { minorSelected(.teen13To15) }
                        Button("16–17") { minorSelected(.teen16To17) }
                        Button("18 or older") { form.cloudAgeConfirmed = true }
                    }
                } else {
                    Section("Email") {
                        TextField("you@example.com", text: $form.email)
                            .textContentType(.username).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityLabel("Email")
                    }
                    if form.step == .verify || form.step == .reset {
                        Section(form.step == .reset ? "Password reset code" : "Email verification") {
                            TextField("Six-digit code", text: $form.code)
                                .textContentType(.oneTimeCode).keyboardType(.numberPad)
                        }
                    }
                    if form.step == .create || form.step == .reset {
                        Section(form.step == .reset ? "New password · 8 to 256 characters" : "Password · 8 to 256 characters") {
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
                    }
                    Section {
                        if let message = form.message { Text(message) }
                        switch form.step {
                        case .create:
                            submit("Create account", .create)
                        case .verify:
                            submit("Verify email", .verify)
                            submit("Resend code", .resend)
                        case .forgot:
                            submit("Send reset code", .requestReset)
                            Button("I already have a code") { form.useExistingCode() }
                        case .reset:
                            submit("Change password", .reset)
                            submit("Request a new code", .requestReset)
                        case .verified, .changed:
                            EmptyView()
                        }
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollContentBackground(.hidden)
            .background(JarStyle.page)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !form.step.finished {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                    }
                }
            }
        }
        .disabled(form.pending != nil)
        .interactiveDismissDisabled(form.pending != nil || form.step.finished)
    }

    private func submit(_ title: String, _ action: SignedOutForm.Action) -> some View {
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
