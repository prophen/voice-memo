import SwiftUI

struct SignInPasswordField: UIViewRepresentable {
    @Binding var text: String
    let visible: Bool
    @Binding var focused: Bool
    let submit: () -> Void

    @MainActor final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: SignInPasswordField
        var updatingVisibility = false

        init(_ parent: SignInPasswordField) { self.parent = parent }

        @objc func edited(_ field: UITextField) {
            guard !updatingVisibility else { return }
            let value = field.text ?? ""
            if value != parent.text { parent.text = value }
        }

        func textFieldDidBeginEditing(_ textField: UITextField) {
            if !parent.focused { parent.focused = true }
        }

        func textFieldDidEndEditing(_ textField: UITextField) {
            if parent.focused { parent.focused = false }
        }

        func textFieldShouldReturn(_ textField: UITextField) -> Bool {
            parent.submit()
            return false
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.placeholder = "Password"
        field.accessibilityLabel = "Password"
        field.isSecureTextEntry = true
        field.textContentType = .password
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.returnKeyType = .go
        field.font = UIFontMetrics.default.scaledFont(for: UIFont(name: "Inter-Regular", size: 16) ?? .systemFont(ofSize: 16))
        field.adjustsFontForContentSizeCategory = true
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.edited), for: .editingChanged)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.parent = self
        if field.isEnabled != context.environment.isEnabled {
            field.isEnabled = context.environment.isEnabled
        }
        if field.text != text { field.text = text }
        context.coordinator.updatingVisibility = true
        Self.setVisible(visible, on: field)
        context.coordinator.updatingVisibility = false
        if focused && !field.isFirstResponder { field.becomeFirstResponder() }
        if !focused && field.isFirstResponder { field.resignFirstResponder() }
    }

    static func setVisible(_ visible: Bool, on field: UITextField) {
        guard field.isSecureTextEntry == visible else { return }
        let selection = field.selectedTextRange
        let value = field.text ?? ""
        field.isSecureTextEntry = !visible
        field.accessibilityValue = visible ? "Visible" : nil
        // UIKit can replace prefilled secure text on the next keystroke.
        // End the edit with a disposable space so UIKit's last-key preview
        // never shows a password character. Remove it before the next frame.
        if !visible && field.isFirstResponder && !value.isEmpty {
            field.text = ""
            field.insertText(value + " ")
            field.deleteBackward()
            if field.text != value { field.text = value }
        }
        if let selection { field.selectedTextRange = selection }
    }
}
