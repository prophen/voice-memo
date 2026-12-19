import Foundation
import Observation

/// One data channel per instance. Only Ask Pip responses can populate cited turns.
@MainActor @Observable public final class PipLiveConversation {
    public struct Caption {
        public let isUser: Bool
        public let start: Double
        public fileprivate(set) var end: Double
        public fileprivate(set) var text: String
    }

    private struct Event: Decodable {
        struct Delegation: Decodable {
            let id: String
            let target: String
        }
        let type: String
        let event_id: String?
        let delegation: Delegation?
        let delta: String?
        let start_ms: Double?
        let end_ms: Double?
    }

    private struct Commentary: Encodable {
        let type = "session.commentary.append"
        let event_id = UUID()
        let delegation_id: String
        let content: String
    }

    public private(set) var call = PipCall()
    public private(set) var captions: [Caption] = []
    public private(set) var isSpeaking = false
    public var outputChanged: (@MainActor (Bool) -> Void)?
    private var outputBlocked = false {
        didSet { if oldValue != outputBlocked { outputChanged?(!outputBlocked) } }
    }
    private var speechTimeout: Task<Void, Never>?
    private var seen: Set<String> = []
    private var eventIDs: ArraySlice<String> = []
    private var delegation: String?
    private let send: (Data) -> Void
    private let ask: @MainActor (PipRequest) async throws -> PipAnswer
    package private(set) var pending: Task<Void, Never>?

    public convenience init(voice: PipVoice, client: APIClient,
                            authorizationFailed: @escaping @MainActor (APIError) -> Void = { _ in },
                            send: @escaping (Data) -> Void) {
        let authorization = client.authorizationID
        self.init(voice: voice, send: send) { request in
            guard client.token?.isEmpty == false, client.authorizationID == authorization else {
                throw URLError(.userAuthenticationRequired)
            }
            do {
                let answer = try await client.ask(request)
                guard client.authorizationID == authorization else { throw URLError(.userAuthenticationRequired) }
                return answer
            } catch let error as APIError where error.status == 401 || error.status == 403 {
                if !Task.isCancelled, client.authorizationID == authorization { authorizationFailed(error) }
                throw error
            }
        }
    }

    package init(voice: PipVoice, send: @escaping (Data) -> Void,
                 ask: @escaping @MainActor (PipRequest) async throws -> PipAnswer) {
        self.send = send
        self.ask = ask
        call.start(voice: voice.rawValue)
    }

    public func receive(_ data: Data) {
        guard let session = call.session,
              let event = try? JSONDecoder().decode(Event.self, from: data) else { return }
        if let id = event.event_id {
            guard seen.insert(id).inserted else { return }
            eventIDs.append(id)
            if seen.count > 4000 { seen.remove(eventIDs.removeFirst()) }
        }
        switch event.type {
        case "session.closed":
            finish(sendClose: false)
        case "error":
            finish(sendClose: true, failure: "Connection lost. Try again.")
        case "session.started":
            call.connected(session)
        case _ where call.phase == .connecting:
            return
        case "session.input_transcript.delta", "session.output_transcript.delta":
            guard !call.muted || event.type == "session.output_transcript.delta" else { return }
            guard let delta = event.delta, let start = event.start_ms, let end = event.end_ms else { return }
            let user = event.type == "session.input_transcript.delta"
            if user {
                outputBlocked = false
                stopSpeaking()
            } else {
                guard !outputBlocked else { return }
                // The live protocol sends caption deltas, not a speech-end event.
                speechTimeout?.cancel()
                isSpeaking = true
                speechTimeout = Task { [weak self] in
                    do { try await Task.sleep(for: .milliseconds(1200)) } catch { return }
                    self?.stopSpeaking()
                }
            }
            if var last = captions.last, last.isUser == user, start - last.end < 1800 {
                captions.removeLast()
                last.text = Self.tail(last.text + delta, limit: 6000)
                last.end = end
                captions.append(last)
            } else {
                if captions.count == 20 { captions.removeFirst() }
                captions.append(Caption(isUser: user, start: start, end: end, text: Self.tail(delta, limit: 6000)))
            }
            if user, let delegation { schedule(delegation, session: session) }
        case "session.delegation.created":
            guard !call.muted, !outputBlocked, let target = event.delegation, target.target == "client", !target.id.isEmpty else { return }
            schedule(target.id, session: session)
        default:
            break
        }
    }

    private static func tail(_ text: String, limit: Int) -> String {
        var units = text.utf16.suffix(limit)
        if let first = units.first, UTF16.isTrailSurrogate(first) { units = units.dropFirst() }
        return String(decoding: units, as: UTF16.self)
    }

    private func schedule(_ id: String, session: UUID) {
        pending?.cancel()
        call.interrupt()
        delegation = id
        pending = Task { [weak self, ask] in
            do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
            guard let request = self?.begin(id, session: session) else { return }
            let answer = try? await ask(request)
            guard !Task.isCancelled else { return }
            self?.complete(answer, id: id, session: session)
        }
    }

    private func begin(_ id: String, session: UUID) -> PipRequest? {
        guard call.session == session, delegation == id else { return nil }
        let text = Self.tail(captions.last(where: { $0.isUser })?.text ?? "", limit: 2000)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            delegation = nil
            pending = nil
            append("The question transcript has not arrived. Please ask the user to repeat the question; no memo lookup has completed.", id: id)
            return nil
        }
        let history = call.turns.suffix(6).filter { !$0.sources.isEmpty }.map {
            PipRequest.Turn(question: $0.question, answer: $0.caption, sourceIds: $0.sources.map(\.id))
        }
        call.ask(text, session: session)
        return PipRequest(question: Self.tail("user: " + text, limit: 2000),
                          timezone: TimeZone.current.identifier, history: history)
    }

    private func complete(_ answer: PipAnswer?, id: String, session: UUID) {
        guard call.session == session, delegation == id, let turn = call.turns.last?.id else { return }
        delegation = nil
        pending = nil
        guard let answer, !answer.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !answer.sources.isEmpty, answer.sources.allSatisfy({
                  !$0.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
                  !$0.quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
              }) else {
            call.resolved(nil, turn: turn)
            outputBlocked = true
            stopSpeaking()
            append("Memo lookup failed. Tell the user it failed and invite them to try again. Do not invent an answer.", id: id)
            return
        }
        call.resolved(answer, turn: turn)
        call.caption(answer.answer, turn: turn, finished: true)
        var chunk = ""
        for scalar in answer.answer.unicodeScalars {
            if chunk.utf8.count + scalar.utf8.count > 450 {
                append(chunk, id: id)
                chunk = ""
            }
            chunk.unicodeScalars.append(scalar)
        }
        append(chunk, id: id)
    }

    private func append(_ content: String, id: String) {
        guard call.session != nil, !Task.isCancelled,
              let data = try? JSONEncoder().encode(Commentary(delegation_id: id, content: content)) else { return }
        send(data)
    }

    private func stopSpeaking() {
        speechTimeout?.cancel()
        speechTimeout = nil
        isSpeaking = false
    }

    public func interrupt() {
        guard call.session != nil else { return }
        outputBlocked = true
        stopSpeaking()
        cancelLookup()
    }

    private func cancelLookup() {
        pending?.cancel()
        pending = nil
        delegation = nil
        call.interrupt()
    }

    public func toggleMute() {
        call.toggleMute()
        if call.muted, call.phase == .listening { cancelLookup() }
    }
    public func setMinimized(_ value: Bool) { call.minimized = value }

    public func end() { finish(sendClose: true) }

    private func finish(sendClose: Bool, failure: String? = nil) {
        guard let session = call.session else { return }
        let ready = call.phase != .connecting
        stopSpeaking()
        outputChanged = nil
        pending?.cancel()
        pending = nil
        delegation = nil
        captions.removeAll()
        seen.removeAll()
        eventIDs.removeAll()
        if let failure { call.fail(failure, session: session) } else { call.end() }
        if ready && sendClose { send(Data(#"{"type":"session.close"}"#.utf8)) }
    }
}
