import Foundation

@MainActor public protocol MemoTransport {
    func memo(id: UUID) async throws -> Memo
    func presign(_ recording: LocalRecording, size: Int) async throws -> Upload
    func upload(file: URL, to: URL) async throws
    func confirm(id: UUID) async throws -> Memo
}
@MainActor public protocol MemoDiscardTransport {
    func memo(id: UUID) async throws -> Memo
    func discard(id: UUID) async throws
}
@MainActor public final class APIClient: MemoTransport, MemoDiscardTransport {
    public let baseURL: URL
    public var token: String?
    #if DEBUG
    public var pauseNextUpload = false
    public var uploadPauseChanged: ((URLSessionTask?, Int64, Int64) -> Void)?
    public var uploadPauseMissed: (() -> Void)?
    private var debugUploadID: UUID?
    #endif
    private let session: URLSession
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
        self.session = session ?? URLSession(configuration: configuration)
    }
    private func call<T: Decodable>(_ path: String, method: String = "GET", body: Data? = nil) async throws -> T {
        var request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/" + path))
        request.httpMethod = method; request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await session.data(for: request)
        try Self.validate(data, response)
        return try JSONDecoder().decode(T.self, from: data)
    }
    private static func validate(_ data: Data, _ response: URLResponse) throws {
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(response.statusCode) else {
            struct Failure: Decodable { let error: String }
            let message = (try? JSONDecoder().decode(Failure.self, from: data).error) ?? "The server could not complete this request. Try again."
            throw APIError(status: response.statusCode, message: message)
        }
    }
    public func login(email: String, password: String) async throws -> Session {
        try await call("login", method: "POST", body: JSONEncoder().encode(["email": email, "password": password]))
    }
    public func account() async throws -> Account { try await call("session") }
    public func logout() async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await call("logout", method: "POST")
    }
    public func ask(_ input: PipRequest) async throws -> PipAnswer {
        try await call("memos/ask", method: "POST", body: JSONEncoder().encode(input))
    }
    public func digest(_ day: RewindDay) async throws -> PipAnswer {
        try await call("memos/digest", method: "POST", body: JSONEncoder().encode(day))
    }
    public func speech(_ text: String, voice: PipVoice) async throws -> Data {
        var request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/speech"))
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(["text": text, "voice": voice.rawValue])
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        return try await downloadAudio(request)
    }
    public func list() async throws -> MemoPage { try await call("memos") }
    public func memo(id: UUID) async throws -> Memo { try await call("memos/\(id.uuidString.lowercased())") }
    public func presign(_ recording: LocalRecording, size: Int) async throws -> Upload {
        struct Input: Encodable { let memoId: String; let size: Int; let durationMs: Int; let contentType = "audio/mp4" }
        return try await call("uploads", method: "POST", body: JSONEncoder().encode(Input(memoId: recording.id.uuidString.lowercased(), size: size, durationMs: recording.durationMs)))
    }
    public func upload(file: URL, to url: URL) async throws {
        guard url.scheme == "https" else { throw URLError(.secureConnectionFailed) }
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue("audio/mp4", forHTTPHeaderField: "Content-Type")
        // Signed storage requests never carry the account bearer token.
        #if DEBUG
        if pauseNextUpload {
            pauseNextUpload = false
            let id = UUID()
            debugUploadID = id
            let gate = DebugUploadPauseDelegate { [weak self] task, sent, total in
                Task { @MainActor [weak self] in
                    guard let self, self.debugUploadID == id, task.state == .suspended else { return }
                    self.uploadPauseChanged?(task, sent, total)
                }
            }
            defer {
                debugUploadID = nil
                uploadPauseChanged?(nil, 0, 0)
            }
            let (data, response) = try await session.upload(for: request, fromFile: file, delegate: gate)
            if !gate.didPause { uploadPauseMissed?() }
            try Self.validate(data, response)
            return
        }
        #endif
        let (data, response) = try await session.upload(for: request, fromFile: file)
        try Self.validate(data, response)
    }
    public func discard(id: UUID) async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await call("memos/\(id.uuidString.lowercased())/discard", method: "POST")
    }
    /// Bounded, cookie-free download. Redirects are refused so credentials never
    /// travel to a storage/CDN URL. The caller owns the private session cache.
    public func audio(id: UUID) async throws -> Data {
        let request = URLRequest(url: baseURL.appending(path: "api/mobile/v1/memos/\(id.uuidString.lowercased())/audio"))
        return try await downloadAudio(request)
    }
    private func downloadAudio(_ input: URLRequest) async throws -> Data {
        var request = input
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (bytes, response) = try await session.bytes(for: request, delegate: NoAudioRedirect())
        if (response as? HTTPURLResponse)?.statusCode == 429 {
            throw APIError(status: 429, message: "Daily AI limit reached. Try again after midnight UTC.")
        }
        try Self.validate(Data(), response)
        let limit = 15 * 1024 * 1024
        guard response.expectedContentLength <= limit else { throw APIError(status: 413, message: "Audio exceeds the 15 MB playback limit.") }
        var data = Data()
        for try await byte in bytes {
            try Task.checkCancellation()
            guard data.count < limit else { throw APIError(status: 413, message: "Audio exceeds the 15 MB playback limit.") }
            data.append(byte)
        }
        guard !data.isEmpty else { throw APIError(status: 0, message: "This audio file is empty.") }
        return data
    }
    public func confirm(id: UUID) async throws -> Memo {
        try await call("memos/\(id.uuidString.lowercased())/confirm", method: "POST")
    }
}

#if DEBUG
/// Suspend on the delegate queue before dispatching UI work. A completed transfer
/// is never reported as a successful mid-upload pause.
private final class DebugUploadPauseDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var paused = false
    private let onPause: @Sendable (URLSessionTask, Int64, Int64) -> Void
    init(onPause: @escaping @Sendable (URLSessionTask, Int64, Int64) -> Void) { self.onPause = onPause }
    var didPause: Bool { lock.withLock { paused } }
    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let shouldPause = lock.withLock {
            guard !paused, totalBytesSent > 0, totalBytesSent < totalBytesExpectedToSend else { return false }
            paused = true
            return true
        }
        guard shouldPause else { return }
        task.suspend()
        onPause(task, totalBytesSent, totalBytesExpectedToSend)
    }
}
#endif

private final class NoAudioRedirect: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
