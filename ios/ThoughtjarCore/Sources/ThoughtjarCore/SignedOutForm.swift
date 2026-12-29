import Foundation
import Observation

struct SignedOutRequest {
    let path: String
    let fields: [String: String]
}

@MainActor @Observable public final class SignedOutForm: Identifiable {
    public enum Entry { case create, verify, forgot }
    public enum Step {
        case create, verify, verified, forgot, reset, changed

        public var finished: Bool { self == .verified || self == .changed }
    }
    public enum Action { case create, verify, resend, requestReset, reset }

    public private(set) var step: Step
    public var email: String
    public var password = ""
    public var code = ""
    public var cloudAgeConfirmed = false
    public private(set) var pending: Action?
    public private(set) var message: String?
    private let api: APIClient

    public init(api: APIClient, email: String, entry: Entry = .create) {
        self.api = api
        self.email = email
        switch entry {
        case .create: step = .create
        case .verify: step = .verify
        case .forgot: step = .forgot
        }
    }

    public func useExistingCode() {
        guard pending == nil, step == .forgot else { return }
        message = nil
        step = .reset
    }

    public func submit(_ action: Action) async {
        guard pending == nil, !step.finished else { return }
        if action == .create && !cloudAgeConfirmed {
            message = "Choose your age range before creating an online account."
            return
        }
        guard let address = validatedSignInEmail(email)?.lowercased() else {
            message = "Enter a valid email address, like you@example.com."
            return
        }
        let path: String
        let next: Step
        switch (step, action) {
        case (.create, .create): (path, next) = ("signup", .verify)
        case (.verify, .verify): (path, next) = ("verify-email", .verified)
        case (.verify, .resend): (path, next) = ("send-verification", .verify)
        case (.forgot, .requestReset), (.reset, .requestReset): (path, next) = ("forgot-password", .reset)
        case (.reset, .reset): (path, next) = ("reset-password", .changed)
        default: return
        }

        var fields = ["email": address]
        if action == .create { fields["cloudAge"] = "adult" }
        if action == .verify || action == .reset {
            guard code.wholeMatch(of: /[0-9]{6}/) != nil else {
                message = "Enter the six-digit code from your email."
                return
            }
            fields["code"] = code
        }
        if action == .create || action == .reset {
            guard (8...256).contains(password.utf16.count) else {
                message = "Use a password with 8 to 256 characters."
                return
            }
            fields["password"] = password
        }

        pending = action
        message = nil
        defer { pending = nil }
        do {
            try await api.submit(SignedOutRequest(path: path, fields: fields))
            email = address
            password = ""
            code = ""
            step = next
            // Signup succeeded. A failed email request should retry only the send.
            if action == .create {
                pending = .resend
                try await api.submit(SignedOutRequest(path: "send-verification", fields: ["email": address]))
            }
            if !step.finished {
                message = "If eligible, check your email for a code."
            }
        } catch let error as APIError where error.status == 429 {
            if let seconds = error.retryAfter, seconds > 0 {
                let retry = Date.now.addingTimeInterval(TimeInterval(seconds))
                let time = retry.formatted(date: Calendar.current.isDateInToday(retry) ? .omitted : .abbreviated, time: .standard)
                message = "Too many attempts. Try again at \(time)."
            } else if pending == .resend {
                message = "Too many attempts. Wait before requesting another code. You can receive up to five codes per hour."
            } else {
                message = "Too many attempts. Wait before trying again."
            }
        } catch let error as APIError where (action == .verify || action == .reset) && error.status == 400 {
            code = ""
            message = "That code is incorrect or expired. Try again or request a new code."
        } catch where pending == .resend {
            message = "Couldn’t confirm the email was sent. Check your inbox or tap Resend code."
        } catch {
            message = "Couldn’t complete the request. Check your connection and try again."
        }
    }
}
