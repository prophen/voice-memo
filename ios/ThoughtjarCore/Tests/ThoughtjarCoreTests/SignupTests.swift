import Foundation
import ThoughtjarCore

private let address = "jar+qa@example.com"
private let password = " sample "

private final class SignupProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    private func fields() -> [String: String]? {
        if let data = request.httpBody { return try? JSONDecoder().decode([String: String].self, from: data) }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        return try? JSONSerialization.jsonObject(with: stream) as? [String: String]
    }

    override func startLoading() {
        guard let url = request.url, url.query == nil, request.httpMethod == "POST",
              request.value(forHTTPHeaderField: "Content-Type") == "application/json",
              request.value(forHTTPHeaderField: "Authorization") == nil,
              request.value(forHTTPHeaderField: "Cookie") == nil,
              let body = fields(), body["email"] == address else { fatalError("Unexpected signup request") }
        let credentials = ["email": address, "password": password]
        var status = 200
        var json = #"{"ok":true}"#
        switch url.path {
        case "/api/mobile/v1/signup":
            precondition(body == credentials)
            if url.host == "offline.invalid" {
                client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
                return
            }
            if url.host == "malformed.invalid" { json = #"{"ok":false}"# }
        case "/api/mobile/v1/send-verification":
            precondition(body == ["email": address])
        case "/api/mobile/v1/verify-email":
            precondition(body.count == 2)
            switch body["code"] {
            case "000001": status = 400
            case "000002": status = 429
            case "012345": break
            default: fatalError("Unexpected verification code")
            }
        case "/api/mobile/v1/login":
            precondition(body == credentials)
            let verified = url.host == "verified.invalid"
            json = #"{"user":{"id":"fake","email":"jar+qa@example.com","verified":\#(verified)},"token":"fake"}"#
        default: fatalError("Unexpected endpoint")
        }
        if url.host == "limited.invalid" { status = 429 }
        if status != 200 { json = #"{"error":"private provider details"}"# }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor func signupChecks() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [SignupProtocol.self]
    let session = URLSession(configuration: config)
    defer { session.invalidateAndCancel() }
    func client(_ scenario: String) throws -> APIClient {
        try APIClient(baseURL: URL(string: "https://\(scenario).invalid")!, session: session)
    }

    let api = try client("unverified")
    let form = SignupForm(api: api, email: "bad")
    form.password = password
    await form.submit(.create)
    try check(form.step == .create && form.message?.contains("email") == true)
    form.email = " Jar+QA@example.com "
    for invalid in ["1234567", String(repeating: "😀", count: 129)] {
        form.password = invalid
        await form.submit(.create)
        try check(form.step == .create && form.message?.contains("password") == true)
    }
    form.password = password
    await form.submit(.create)
    try check(form.step == .verify && form.email == address && form.password.isEmpty)
    let notice = "If eligible, check your email for a code."
    try check(form.message == notice && api.token == nil)
    for invalid in ["", "12345", "1234567", "１２３４５６", "12345a"] {
        form.code = invalid
        await form.submit(.verify)
        try check(form.message?.contains("six-digit") == true && form.pending == nil)
    }
    form.code = "000001"
    await form.submit(.verify)
    try check(form.step == .verify && form.code.isEmpty && form.message?.contains("expired") == true)
    form.code = "000002"
    await form.submit(.verify)
    try check(form.pending == nil && form.message?.contains("Wait") == true && form.code == "000002")
    await form.submit(.resend)
    try check(form.step == .verify && form.message == notice && form.code.isEmpty && api.token == nil)
    form.code = "012345"
    await form.submit(.verify)
    try check(form.step == .verified && form.code.isEmpty && api.token == nil)
    do {
        _ = try await api.login(email: address, password: password)
        throw CheckFailure("Accepted an unverified session")
    } catch let error as APIError { try check(error.status == 403) }
    let signedIn = try await client("verified").login(email: address, password: password)
    try check(signedIn.user.verified)

    for scenario in ["offline", "malformed", "limited"] {
        let retry = SignupForm(api: try client(scenario), email: address)
        retry.password = password
        await retry.submit(.create)
        try check(retry.step == .create && retry.pending == nil && retry.password == password)
        try check(retry.message?.contains(scenario == "limited" ? "Wait" : "try again") == true)
    }
    let resume = SignupForm(api: try client("limited"), email: address, verifying: true)
    resume.code = "012345"
    await resume.submit(.resend)
    try check(resume.step == .verify && resume.pending == nil && resume.code == "012345")
    try check(resume.message?.contains("Wait") == true)
    print("Passed offline signup, verification, resend and verified sign-in checks.")
}
