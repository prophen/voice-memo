import Foundation
import ThoughtjarCore

private let offer = "v=0\r\ns=synthetic offer\r\n"

private final class SessionProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let scenario = url.host!.components(separatedBy: ".")[0]
        let voice = scenario == "cedar" ? "cedar" : "marin"
        guard request.httpMethod == "POST", url.path == "/api/mobile/v1/live", url.query == nil,
              request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic",
              request.value(forHTTPHeaderField: "Content-Type") == "application/json",
              request.value(forHTTPHeaderField: "Cookie") == nil,
              request.value(forHTTPHeaderField: "Origin") == nil,
              body() == ["voice": voice, "sdp": offer] else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        if scenario == "offline" {
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
            return
        }
        let status = Int(scenario) ?? 201
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        let json = switch scenario {
        case "empty": #"{"session":{"id":" "},"transport":{"sdp":"answer"}}"#
        case "missing": #"{"session":{"id":"local"}}"#
        case "blank": #"{"session":{"id":"local"},"transport":{"sdp":""}}"#
        default: status == 201 ? #"{"session":{"id":"local"},"transport":{"sdp":"answer"}}"# : #"{"error":"private"}"#
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    private func body() -> [String: String]? {
        if let data = request.httpBody { return try? JSONDecoder().decode([String: String].self, from: data) }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        return try? JSONSerialization.jsonObject(with: stream) as? [String: String]
    }
}

@MainActor func pipSessionChecks() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [SessionProtocol.self]
    let session = URLSession(configuration: config)
    defer { session.invalidateAndCancel() }
    func client(_ scenario: String) throws -> APIClient {
        let client = try APIClient(baseURL: URL(string: "https://\(scenario).invalid")!, token: "synthetic", session: session)
        client.processingAllowed = true
        return client
    }
    for voice in PipVoice.allCases {
        let result = try await client(voice.rawValue).startPipSession(offer: offer, voice: voice)
        try check(result.session.id == "local" && result.transport.sdp == "answer")
    }
    for status in [200, 401, 403, 429, 502] {
        do {
            _ = try await client(String(status)).startPipSession(offer: offer, voice: .marin)
            throw CheckFailure("Unexpected session")
        } catch let error as APIError {
            try check(error.status == status && !error.message.contains("private"))
        }
    }
    for scenario in ["empty", "missing", "blank", "offline"] {
        do {
            _ = try await client(scenario).startPipSession(offer: offer, voice: .marin)
            throw CheckFailure("Unexpected session")
        } catch let error as URLError {
            try check(error.code == (scenario == "offline" ? .networkConnectionLost : .badServerResponse))
        }
    }
    let api = try client("marin")
    for bad in ["v=0", "v=0" + String(repeating: "é", count: 33000)] {
        do {
            _ = try await api.startPipSession(offer: bad, voice: .marin)
            throw CheckFailure("Expected invalid offer")
        } catch let error as APIError { try check(error.status == 400) }
    }
    // The queued sign-out runs when the exchange suspends on the main actor.
    Task { @MainActor in api.token = nil }
    do {
        _ = try await api.startPipSession(offer: offer, voice: .marin)
        throw CheckFailure("Accepted a stale answer")
    } catch let error as APIError { try check(error.status == 401) }
    do {
        _ = try await api.startPipSession(offer: offer, voice: .marin)
        throw CheckFailure("Accepted a signed-out call")
    } catch let error as APIError { try check(error.status == 401) }
    api.token = "synthetic"
    api.processingAllowed = true
    let pending = Task { @MainActor in
        try await api.startPipSession(offer: offer, voice: .marin)
    }
    Task { @MainActor in pending.cancel() }
    do {
        _ = try await pending.value
        throw CheckFailure("Accepted a cancelled call")
    } catch is CancellationError {} catch let error as URLError { try check(error.code == .cancelled) }
    print("Passed offline Pip session contract, authorization, cancellation and failure checks.")
}
