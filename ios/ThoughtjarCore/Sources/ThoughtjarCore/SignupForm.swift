import Foundation
import Observation

struct SignupRequest {
    let path: String
    let fields: [String: String]
}

@MainActor @Observable public final class SignupForm: Identifiable {
    public enum Step { case create, verify, verified }
    public enum Action { case create, verify, resend }

    public private(set) var step: Step
    public var email: String
    public var password = ""
    public var code = ""
    public private(set) var pending: Action?
    public private(set) var message: String?
    private let api: APIClient

    public init(api: APIClient, email: String, verifying: Bool = false) {
        self.api = api
        self.email = email
        step = verifying ? .verify : .create
    }

    public func submit(_ action: Action) async {
        guard pending == nil, step != .verified else { return }
        guard let address = validatedSignInEmail(email)?.lowercased() else {
            message = "Enter a valid email address, like you@example.com."
            return
        }
        let request: SignupRequest
        switch (step, action) {
        case (.create, .create):
            guard (8...256).contains(password.utf16.count) else {
                message = "Use a password with 8 to 256 characters."
                return
            }
            request = SignupRequest(path: "signup", fields: ["email": address, "password": password])
        case (.verify, .verify):
            guard code.wholeMatch(of: /[0-9]{6}/) != nil else {
                message = "Enter the six-digit code from your email."
                return
            }
            request = SignupRequest(path: "verify-email", fields: ["email": address, "code": code])
        case (.verify, .resend):
            request = SignupRequest(path: "send-verification", fields: ["email": address])
        default: return
        }

        pending = action
        message = nil
        defer { pending = nil }
        do {
            try await api.submit(request)
            email = address
            password = ""
            code = ""
            if action == .verify {
                step = .verified
            } else {
                step = .verify
                message = "If eligible, check your email for a code."
            }
        } catch let error as APIError where error.status == 429 {
            message = "Too many attempts. Wait before trying again."
        } catch let error as APIError where action == .verify && error.status == 400 {
            code = ""
            message = "That code is incorrect or expired. Try again or request a new code."
        } catch {
            message = "Couldn’t complete the request. Check your connection and try again."
        }
    }
}
