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
            precondition(body == credentials.merging(["cloudAge": "adult"]) { _, value in value })
            if url.host == "offline.invalid" {
                client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
                return
            }
            if url.host == "malformed.invalid" { json = #"{"ok":false}"# }
        case "/api/mobile/v1/send-verification":
            precondition(body == ["email": address])
            if url.host == "send-limited.invalid" { status = 429 }
            if url.host == "send-failed.invalid" { status = 502 }
        case "/api/mobile/v1/verify-email":
            precondition(body.count == 2)
            switch body["code"] {
            case "000001": status = 400
            case "000002": status = 429
            case "012345": break
            default: fatalError("Unexpected verification code")
            }
        case "/api/mobile/v1/forgot-password", "/api/mobile/v1/reset-password":
            if url.lastPathComponent == "forgot-password" {
                precondition(body == ["email": address])
            } else {
                precondition(body.count == 3 && body["password"] == password)
                switch body["code"] {
                case "000001": status = 400
                case "000002": status = 429
                case "012345": break
                default: fatalError("Unexpected reset code")
                }
            }
            if url.host == "offline.invalid" {
                client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
                return
            }
            json = url.host == "malformed.invalid" ? #"{"ok":false}"# : #"{"ok":true,"token":"ignored"}"#
        case "/api/mobile/v1/login":
            precondition(body == credentials)
            let verified = url.host == "verified.invalid"
            json = #"{"user":{"id":"fake","email":"jar+qa@example.com","verified":\#(verified)},"token":"fake"}"#
        default: fatalError("Unexpected endpoint")
        }
        if url.host == "limited.invalid" { status = 429 }
        if status != 200 { json = #"{"error":"private provider details"}"# }
        let headers = url.host == "send-limited.invalid" ? ["Retry-After": "90"] : nil
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers)!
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
    let form = SignedOutForm(api: api, email: "bad")
    form.password = password
    await form.submit(.create)
    try check(form.step == .create && form.message?.contains("age range") == true)
    form.cloudAgeConfirmed = true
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

    let reset = SignedOutForm(api: api, email: "bad", entry: .forgot)
    await reset.submit(.requestReset)
    try check(reset.step == .forgot && reset.message?.contains("email") == true)
    reset.email = " Jar+QA@example.com "
    await reset.submit(.requestReset)
    try check(reset.step == .reset && reset.email == address && reset.message == notice && api.token == nil)
    reset.password = password
    for invalid in ["", "12345", "1234567", "１２３４５６", "12345a"] {
        reset.code = invalid
        await reset.submit(.reset)
        try check(reset.message?.contains("six-digit") == true && reset.pending == nil)
    }
    reset.code = "012345"
    for invalid in ["1234567", String(repeating: "😀", count: 129)] {
        reset.password = invalid
        await reset.submit(.reset)
        try check(reset.step == .reset && reset.message?.contains("password") == true)
    }
    reset.password = password
    reset.code = "000001"
    await reset.submit(.reset)
    try check(reset.step == .reset && reset.code.isEmpty && reset.message?.contains("expired") == true)
    reset.code = "000002"
    await reset.submit(.reset)
    try check(reset.message?.contains("Wait") == true && reset.code == "000002" && reset.pending == nil)
    await reset.submit(.requestReset)
    try check(reset.message == notice && reset.code.isEmpty && reset.password.isEmpty)
    reset.code = "012345"
    reset.password = password
    await reset.submit(.reset)
    try check(reset.step == .changed && reset.message == nil && api.token == nil)
    try check(reset.email == address && reset.code.isEmpty && reset.password.isEmpty)
    do {
        _ = try await api.login(email: address, password: password)
        throw CheckFailure("Accepted an unverified session")
    } catch let error as APIError { try check(error.status == 403) }
    let signedIn = try await client("verified").login(email: address, password: password)
    try check(signedIn.user.verified)

    for scenario in ["offline", "malformed", "limited"] {
        let retry = SignedOutForm(api: try client(scenario), email: address)
        retry.cloudAgeConfirmed = true
        retry.password = password
        await retry.submit(.create)
        try check(retry.step == .create && retry.pending == nil && retry.password == password)
        try check(retry.message?.contains(scenario == "limited" ? "Wait" : "try again") == true)

        let recovery = SignedOutForm(api: try client(scenario), email: address, entry: .forgot)
        await recovery.submit(.requestReset)
        try check(recovery.step == .forgot && recovery.pending == nil && recovery.message == retry.message)
        recovery.useExistingCode()
        recovery.code = "012345"
        recovery.password = password
        await recovery.submit(.reset)
        try check(recovery.step == .reset && recovery.pending == nil && recovery.message == retry.message)
        try check(recovery.code == "012345" && recovery.password == password)
    }
    for scenario in ["send-limited", "send-failed"] {
        let signup = SignedOutForm(api: try client(scenario), email: address)
        signup.cloudAgeConfirmed = true
        signup.password = password
        await signup.submit(.create)
        try check(signup.step == .verify && signup.password.isEmpty && signup.pending == nil)
        let expected = scenario == "send-limited" ? "Try again at " : "Resend code"
        try check(signup.message?.contains(expected) == true)
        signup.code = "012345"
        await signup.submit(.resend)
        try check(signup.message?.contains(expected) == true && signup.code == "012345")
        await signup.submit(.verify)
        try check(signup.step == .verified)
    }
    let resume = SignedOutForm(api: try client("limited"), email: address, entry: .verify)
    resume.code = "012345"
    await resume.submit(.resend)
    try check(resume.step == .verify && resume.pending == nil && resume.code == "012345")
    try check(resume.message?.contains("Wait") == true)
    print("Passed offline signup, verification, resend and verified sign-in checks.")
    print("Passed offline password reset checks.")
}
