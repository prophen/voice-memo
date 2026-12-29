import Foundation

@MainActor public protocol MemoTransport {
    func memo(id: UUID) async throws -> Memo
    func presign(_ recording: LocalRecording, size: Int) async throws -> Upload
    func upload(file: URL, format: RecordingFormat, to: URL) async throws
    func confirm(id: UUID) async throws -> Memo
}
@MainActor public protocol MemoDiscardTransport {
    func memo(id: UUID) async throws -> Memo
    func discard(id: UUID) async throws
}
@MainActor public protocol MemoDeleteTransport {
    func deleteMemo(id: UUID) async throws
}
@MainActor public final class APIClient: MemoTransport, MemoDiscardTransport, MemoDeleteTransport {
    public let baseURL: URL
    public let draftGeneration = DraftGeneration()
    public var token: String? {
        didSet {
            guard oldValue != token else { return }
            processingAllowed = false
            authorizationID = UUID()
            draftGeneration.reset()
            authorizationChanged?()
        }
    }
    public var processingAllowed = false

    private func requireProcessingPermission() throws {
        guard token?.isEmpty == false else { throw APIError(status: 401, message: "Sign in again.") }
        guard processingAllowed else {
            throw APIError(status: 412, message: "To use this feature, open Account and allow OpenAI processing.")
        }
    }

    public var authorizationChanged: (() -> Void)?
    private(set) var authorizationID = UUID()
    #if DEBUG
    public var pauseNextUpload = false
    public var uploadProgress: ((DebugUploadBytes, URLSessionTask?) -> Void)?
    private var debugBody: DebugUploadBody?
    public func resumeDebugUpload() { debugBody?.resume() }
    private var isolatedUpload = false

    public static func localUploadTest(origin: String, delegate: any URLSessionTaskDelegate) throws -> APIClient {
        try localUploadTest(origin: origin, configuration: .ephemeral, delegate: delegate)
    }

    package static func localUploadTest(origin: String, configuration: URLSessionConfiguration,
                                        delegate: (any URLSessionTaskDelegate)? = nil) throws -> APIClient {
        guard let url = URL(string: origin), let host = url.host,
              origin == "https://" + host + (url.port.map { ":\($0)" } ?? ""),
              (1...65535).contains(url.port ?? 443) else { throw URLError(.badURL) }
        let octets = host.split(separator: ".").compactMap { UInt8($0) }
        guard octets.count == 4, octets.map({ String($0) }).joined(separator: ".") == host,
              octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1]))
                || (octets[0] == 192 && octets[1] == 168) else { throw URLError(.badURL) }

        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 180
        let session = URLSession(configuration: configuration, delegate: delegate ?? NoRedirect(), delegateQueue: nil)
        let client = try APIClient(baseURL: url, session: session)
        client.isolatedUpload = true
        return client
    }

    private func checkUploadDestination(_ url: URL) throws {
        guard isolatedUpload else { return }
        guard url.scheme == "https", url.host == baseURL.host, url.port == baseURL.port,
              url.user == nil, url.password == nil, url.fragment == nil,
              url.absoluteString.hasPrefix(baseURL.absoluteString + "/") else {
            throw APIError(status: 0, message: "Upload must stay on the configured test server.")
        }
    }
    #endif
    private let transport: URLSession
    public var accessSuspended = false

    private var session: URLSession {
        get throws {
            guard !accessSuspended else { throw CancellationError() }
            return transport
        }
    }

    public func cancelPendingRequests() async {
        for task in await transport.allTasks { task.cancel() }
    }
    public init(baseURL: URL, token: String? = nil, session: URLSession? = nil) throws {
        guard baseURL.scheme == "https", baseURL.host != nil,
              baseURL.user == nil, baseURL.password == nil,
              baseURL.query == nil, baseURL.fragment == nil,
              baseURL.path.isEmpty || baseURL.path == "/" else {
            throw APIError(status: 0, message: "Configure an HTTPS server origin.")
        }
        self.baseURL = baseURL; self.token = token
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 180
        self.transport = session ?? URLSession(configuration: configuration)
    }
    private func call<T: Decodable>(_ path: String, query: [URLQueryItem] = [], method: String = "GET", body: Data? = nil, accountControl: Bool = false) async throws -> T {
        var url = baseURL.appending(path: "api/mobile/v1/" + path)
        if !query.isEmpty {
            guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw URLError(.badURL) }
            parts.queryItems = query
            // URLSearchParams decodes a raw plus as a space.
            parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
            guard let encoded = parts.url else { throw URLError(.badURL) }
            url = encoded
        }
        var request = URLRequest(url: url)
        request.httpMethod = method; request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let client = try accountControl ? transport : session
        let (data, response) = try await client.data(for: request, delegate: NoRedirect())
        try Self.validate(data, response)
        return try JSONDecoder().decode(T.self, from: data)
    }
    private static func validate(_ data: Data, _ response: URLResponse) throws {
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(response.statusCode) else {
            struct Failure: Decodable { let error: String }
            let message = (try? JSONDecoder().decode(Failure.self, from: data).error) ?? "The server could not complete this request. Try again."
            let retryAfter = response.value(forHTTPHeaderField: "Retry-After").flatMap { Int($0) }
            throw APIError(status: response.statusCode, message: message, retryAfter: retryAfter)
        }
    }
    private func signedOutPost<T: Decodable>(_ path: String, fields: [String: String], accountControl: Bool = false) async throws -> T {
        var request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/" + path))
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(fields)
        let client = try accountControl ? transport : session
        let (data, response) = try await client.data(for: request, delegate: NoRedirect())
        try Self.validate(data, response)
        return try JSONDecoder().decode(T.self, from: data)
    }
    func submit(_ request: SignedOutRequest) async throws {
        struct Ack: Decodable { let ok: Bool }
        let result: Ack = try await signedOutPost(request.path, fields: request.fields)
        guard result.ok else { throw URLError(.badServerResponse) }
    }
    public func login(email: String, password: String) async throws -> Session {
        let result: Session = try await signedOutPost("login", fields: ["email": email, "password": password])
        guard result.user.verified else { throw Self.unverified }
        return result
    }
    // Only existing-account authentication and policy reporting can run while the gate is closed.
    // There is no restricted signup, upload, AI, content-read or purchase exception.
    public func loginForAccountControl(email: String, password: String, band: MinorAgeBand?) async throws -> Session {
        var fields = ["email": email, "password": password]
        if let band { fields["ageBand"] = band.rawValue }
        let result: Session = try await signedOutPost("login", fields: fields, accountControl: true)
        guard result.user.verified else { throw Self.unverified }
        return result
    }
    public func ageRestricted() async throws -> Bool {
        struct Status: Decodable { let restricted: Bool }
        let result: Status = try await call("age-access", accountControl: true)
        return result.restricted
    }
    public func reportMinorAgeBand(_ band: MinorAgeBand) async throws {
        struct Status: Decodable { let restricted: Bool }
        let result: Status = try await call("age-access", method: "POST", body: JSONEncoder().encode(["band": band.rawValue]), accountControl: true)
        guard result.restricted else { throw URLError(.badServerResponse) }
    }
    private static let unverified = APIError(status: 403, message: "Verify your email before signing in.")
    public struct Plan: Decodable, Sendable {
        public let accountToken: UUID
        public let plus: Bool
        public let minutes: Int
        public let questions: Int
        public let usedMilliseconds: Int
        public let usedQuestions: Int
    }
    public func plan() async throws -> Plan {
        try await call("plan")
    }
    public func verifyPurchase(transactionID: String, environment: String) async throws -> Plan {
        let fields = ["transactionId": transactionID, "environment": environment]
        return try await call("plan", method: "POST", body: JSONEncoder().encode(fields))
    }
    public func account() async throws -> Account {
        let user: Account = try await call("session")
        guard user.verified else { throw Self.unverified }
        return user
    }
    public func deletionConfirmed(owner: String, requestID: UUID) async throws -> Bool {
        struct Status: Decodable { let confirmed: Bool }
        let status: Status = try await signedOutPost("deletion-receipt", fields: [
            "owner": owner, "requestId": requestID.uuidString.lowercased()
        ], accountControl: true)
        return status.confirmed
    }
    public func deleteAccount(password: String, requestID: UUID = UUID()) async throws {
        struct Receipt: Decodable { let ok: Bool }
        guard let token else { throw APIError(status: 401, message: "Sign in again.") }
        var request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/delete-account"))
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["password": password, "requestId": requestID.uuidString.lowercased()])
        let (data, response) = try await transport.data(for: request, delegate: NoRedirect())
        try Self.validate(data, response)
        guard try JSONDecoder().decode(Receipt.self, from: data).ok else {
            throw URLError(.badServerResponse)
        }
    }
    public func logout() async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await call("logout", method: "POST", accountControl: true)
    }
    public func ask(_ input: PipRequest) async throws -> PipAnswer {
        try requireProcessingPermission()
        return try await call("memos/ask", method: "POST", body: JSONEncoder().encode(input))
    }
    public func startPipSession(offer: String, voice: PipVoice) async throws -> PipSession {
        try requireProcessingPermission()
        try Task.checkCancellation()
        let signedOut = APIError(status: 401, message: "Sign in again to talk to Pip.")
        guard let token, !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw signedOut }
        let authorization = authorizationID
        let body = try JSONEncoder().encode(["sdp": offer, "voice": voice.rawValue])
        guard offer.hasPrefix("v=0"), (20...60000).contains(offer.utf16.count), body.count <= 65000 else {
            throw APIError(status: 400, message: "Invalid call offer.")
        }
        var request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/live"))
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        try Task.checkCancellation()
        guard authorization == authorizationID else { throw signedOut }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 401: throw signedOut
        case 403: throw APIError(status: status, message: "Verify your account to talk to Pip.")
        case 429: throw APIError(status: status, message: "Call limit reached. Try again later.")
        case 201:
            guard let result = try? JSONDecoder().decode(PipSession.self, from: data),
                  !result.session.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !result.transport.sdp.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw URLError(.badServerResponse)
            }
            return result
        default: throw APIError(status: status, message: "Couldn’t connect to Pip. Try again.")
        }
    }
    public func digest(_ day: RewindDay) async throws -> PipAnswer {
        try requireProcessingPermission()
        return try await call("memos/digest", method: "POST", body: JSONEncoder().encode(day))
    }
    public func speech(_ text: String, voice: PipVoice) async throws -> Data {
        try requireProcessingPermission()
        var request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/speech"))
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(["text": text, "voice": voice.rawValue])
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        return try await downloadAudio(request).data
    }
    public func timeline() async throws -> [TimelineMemo] {
        guard token?.isEmpty == false else { throw APIError(status: 401, message: "Sign in again.") }
        let authorization = authorizationID
        let rows: [TimelineMemo] = try await call("memos/timeline")
        guard authorization == authorizationID else { throw CancellationError() }
        return rows
    }
    public func list(filter: MemoFilter = MemoFilter(), offset: Int = 0) async throws -> MemoPage {
        try await call("memos", query: filter.queryItems(offset: offset))
    }
    public func memo(id: UUID) async throws -> Memo { try await call("memos/\(id.uuidString.lowercased())") }
    public func setSharing(id: UUID, enabled: Bool) async throws -> URL? {
        guard let token, !token.isEmpty else { throw APIError(status: 401, message: "Sign in again.") }
        let authorization = authorizationID
        let path = "api/mobile/v1/memos/\(id.uuidString.lowercased())/share"
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["enabled": enabled])
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        guard authorization == authorizationID else { throw CancellationError() }
        try Self.validate(data, response)
        let result = try JSONDecoder().decode([String: String?].self, from: data)
        guard let shareToken = result["token"], (shareToken != nil) == enabled else {
            throw URLError(.badServerResponse)
        }
        return try publicLink(token: shareToken)
    }
    public func reminder(id: UUID) async throws -> ReminderSuggestion {
        try requireProcessingPermission()
        return try await call("memos/\(id.uuidString.lowercased())/reminder", method: "POST")
    }
    public func presign(_ recording: LocalRecording, size: Int) async throws -> Upload {
        try requireProcessingPermission()
        struct Input: Encodable { let memoId: String; let size: Int; let durationMs: Int; let contentType: String }
        let upload: Upload = try await call("uploads", method: "POST", body: JSONEncoder().encode(Input(memoId: recording.id.uuidString.lowercased(), size: size, durationMs: recording.durationMs, contentType: recording.format.contentType)))
        #if DEBUG
        try checkUploadDestination(upload.url)
        #endif
        return upload
    }
    public func upload(file: URL, format: RecordingFormat, to url: URL) async throws {
        try requireProcessingPermission()
        #if DEBUG
        try checkUploadDestination(url)
        #endif
        guard url.scheme == "https" else { throw URLError(.secureConnectionFailed) }
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue(format.contentType, forHTTPHeaderField: "Content-Type")
        // Signed storage requests never carry the account bearer token.
        #if DEBUG
        if pauseNextUpload {
            pauseNextUpload = false
            defer {
                debugBody?.close()
                debugBody = nil
            }
            let audio = try Data(contentsOf: file, options: .mappedIfSafe)
            let body = try DebugUploadBody(audio: audio)
            debugBody = body
            request.setValue(String(audio.count), forHTTPHeaderField: "Content-Length")
            request.httpBodyStream = body.input
            let progress = DebugUploadProgress(blockRedirects: isolatedUpload) { [weak self, weak body] task, bytes in
                guard let self, let body, self.debugBody === body else { return }
                let paused = task.state == .running && body.observe(sent: bytes.sent)
                self.uploadProgress?(bytes, paused ? task : nil)
            }
            defer { if let last = progress.snapshot { uploadProgress?(last, nil) } }
            let (data, response) = try await session.data(for: request, delegate: progress)
            guard body.finishedWriting else {
                throw APIError(status: 0, message: "The test upload ended before all bytes were supplied. Interruption not verified.")
            }
            try Self.validate(data, response)
            return
        }
        #endif
        let (data, response) = try await session.upload(for: request, fromFile: file)
        try Self.validate(data, response)
    }
    public func deleteMemo(id: UUID) async throws {
        struct OK: Decodable { let ok: Bool }
        let result: OK = try await call("memos/\(id.uuidString.lowercased())/delete", method: "POST")
        guard result.ok else { throw URLError(.badServerResponse) }
    }
    public func generateDraft(_ kind: DraftKind, from memo: Memo) async throws -> Memo {
        try requireProcessingPermission()
        guard let token, !token.isEmpty else { throw APIError(status: 401, message: "Sign in again.") }
        guard memo.canGenerateDraft, let memoID = UUID(uuidString: memo.id) else {
            throw APIError(status: 412, message: "Wait for this memo to finish processing.")
        }
        let sessionID = authorizationID
        let id = try draftGeneration.begin(memoID, kind: kind)
        do {
            let body = try JSONEncoder().encode(["kind": kind.rawValue, "requestId": id])
            let data = try await mutationData("api/mobile/v1/memos/\(memoID.uuidString.lowercased())/drafts", method: "POST", body: body)
            guard sessionID == authorizationID else { throw CancellationError() }
            let action = try JSONDecoder().decode(MemoAction.self, from: data)
            guard action.id == id, action.kind == kind.rawValue, SavedDraft(action) != nil else {
                throw URLError(.badServerResponse)
            }
            var updated = memo
            updated.actions = [action] + (memo.actions ?? []).filter { $0.id != id }
            draftGeneration.finish(memoID, kind: kind, id: id)
            return updated
        } catch {
            guard sessionID == authorizationID else { throw CancellationError() }
            draftGeneration.finish(memoID, kind: kind, id: id, error: error)
            throw error
        }
    }
    public func deleteDraft(_ draft: SavedDraft, from memo: Memo) async throws -> Memo {
        guard let memoID = UUID(uuidString: memo.id), let draftID = UUID(uuidString: draft.id),
              memo.savedDrafts.contains(draft) else {
            throw APIError(status: 400, message: "Refresh this memo before deleting the draft.")
        }
        let path = "api/mobile/v1/memos/\(memoID.uuidString.lowercased())/drafts/\(draftID.uuidString.lowercased())"
        try await performMutation(path, method: "DELETE")
        _ = draftGeneration.reconcile(memo)
        var updated = memo
        updated.actions?.removeAll { $0.id == draft.id }
        return updated
    }
    public func emailTranscript(_ email: TranscriptEmail.Request, memoID: UUID) async throws {
        let path = "api/mobile/v1/memos/\(memoID.uuidString.lowercased())/email"
        try await performMutation(path, method: "POST", body: JSONEncoder().encode(email))
    }
    private func performMutation(_ path: String, method: String, body: Data? = nil) async throws {
        let data = try await mutationData(path, method: method, body: body)
        struct Result: Decodable { let ok: Bool }
        guard try JSONDecoder().decode(Result.self, from: data).ok else { throw URLError(.badServerResponse) }
    }
    private func mutationData(_ path: String, method: String, body: Data?) async throws -> Data {
        guard let token, !token.isEmpty else { throw APIError(status: 401, message: "Sign in again.") }
        let authorization = authorizationID
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = method
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        request.httpShouldHandleCookies = false
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        guard authorization == authorizationID else { throw CancellationError() }
        try Self.validate(data, response)
        return data
    }
    public func discard(id: UUID) async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await call("memos/\(id.uuidString.lowercased())/discard", method: "POST")
    }
    /// Bounded, cookie-free download. Redirects are refused so credentials never
    /// travel to a storage/CDN URL. The caller owns the private session cache.
    public func audio(id: UUID) async throws -> Data {
        try await downloadAudio(memoAudioRequest(id)).data
    }
    public func originalAudio(id: UUID) async throws -> OriginalAudio {
        guard token?.isEmpty == false else { throw URLError(.userAuthenticationRequired) }
        let authorization = authorizationID
        let (data, response) = try await downloadAudio(memoAudioRequest(id))
        guard authorization == authorizationID else { throw CancellationError() }
        return try OriginalAudio(id: id, data: data, contentType: response.mimeType,
                                 expectedLength: response.expectedContentLength, status: response.statusCode)
    }
    private func memoAudioRequest(_ id: UUID) -> URLRequest {
        URLRequest(url: baseURL.appending(path: "api/mobile/v1/memos/\(id.uuidString.lowercased())/audio"))
    }
    private func downloadAudio(_ input: URLRequest) async throws -> (data: Data, response: HTTPURLResponse) {
        var request = input
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (bytes, response) = try await session.bytes(for: request, delegate: NoRedirect())
        if (response as? HTTPURLResponse)?.statusCode == 429 {
            throw APIError(status: 429, message: "Daily AI limit reached. Try again after midnight UTC.")
        }
        try Self.validate(Data(), response)
        let limit = 15 * 1024 * 1024
        guard response.expectedContentLength <= limit else { throw APIError(status: 413, message: "Audio exceeds the 15 MB playback limit.") }
        // A stalled body may never deliver another byte to check cancellation.
        let transfer = bytes.task
        let data = try await withTaskCancellationHandler {
            var data = Data()
            for try await byte in bytes {
                try Task.checkCancellation()
                guard data.count < limit else { throw APIError(status: 413, message: "Audio exceeds the 15 MB playback limit.") }
                data.append(byte)
            }
            try Task.checkCancellation()
            return data
        } onCancel: {
            transfer.cancel()
        }
        guard !data.isEmpty else { throw APIError(status: 0, message: "This audio file is empty.") }
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
    public func confirm(id: UUID) async throws -> Memo {
        try requireProcessingPermission()
        return try await call("memos/\(id.uuidString.lowercased())/confirm", method: "POST")
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
