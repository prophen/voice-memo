import Foundation

public struct TranscriptEmail {
    public struct Request: Encodable, Equatable {
        public let requestId: UUID
        public let to: String
        public let includeSummary: Bool
    }

    public enum State: Equatable {
        case editing, sending, sent, failed(String)
    }

    public private(set) var state: State = .editing
    private var request: Request?

    public init() {}

    public mutating func begin(to recipient: String, includeSummary: Bool) -> Request? {
        switch state {
        case .editing:
            guard let to = validatedSignInEmail(recipient) else { return nil }
            request = Request(requestId: UUID(), to: to, includeSummary: includeSummary)
        case .failed:
            // A lost response does not mean the provider failed to send.
            break
        case .sending, .sent:
            return nil
        }
        state = .sending
        return request
    }

    public mutating func finish(error: Error? = nil) {
        guard state == .sending else { return }
        if let error {
            let message = (error as? APIError)?.message ?? "Delivery could not be confirmed."
            state = .failed(message)
        } else {
            state = .sent
        }
    }
}
