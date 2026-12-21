import Foundation
import ThoughtjarCore

private final class MemoLookupProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = request.httpBody
        if let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var bytes = [UInt8](repeating: 0, count: 1024)
            var data = Data()
            while true {
                let count = stream.read(&bytes, maxLength: bytes.count)
                if count <= 0 { break }
                data.append(contentsOf: bytes.prefix(count))
            }
            body = data
        }
        guard request.httpMethod == "POST", request.url?.path == "/api/mobile/v1/memos/ask",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer local-test",
              let body, let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
              json["timezone"] as? String == TimeZone.current.identifier,
              let history = json["history"] as? [[String: Any]] else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }

        let memo = "ac8e387f-fb89-4a4e-94e0-12c53658c953"
        let answer: String
        switch json["question"] as? String {
        case "user: When is class?" where history.isEmpty:
            answer = "Saturday."
        case "user: Where?" where history.count == 1 &&
            history[0]["question"] as? String == "When is class?" &&
            history[0]["answer"] as? String == "Saturday." &&
            history[0]["sourceIds"] as? [String] == [memo]:
            answer = "Maple Street."
        default:
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let result = """
        {"answer":"\(answer)","sources":[{"id":"\(memo)","title":"Pottery","quote":"Class on Saturday at Maple Street.","createdAt":"2026-01-01T00:00:00Z"}]}
        """
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(result.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

private let started = Data(#"{"type":"session.started"}"#.utf8)
private let question = Data(#"{"type":"session.input_transcript.delta","event_id":"a","delta":"When is class?","start_ms":0,"end_ms":100}"#.utf8)
private let correction = Data(#"{"type":"session.input_transcript.delta","delta":" I mean pottery.","start_ms":200,"end_ms":300}"#.utf8)
private let delegate = Data(#"{"type":"session.delegation.created","delegation":{"id":"request_1","target":"client"}}"#.utf8)

@MainActor func liveConversationChecks(answer: PipAnswer) async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [MemoLookupProtocol.self]
    let api = try APIClient(baseURL: URL(string: "https://example.invalid")!, token: "local-test",
                            session: URLSession(configuration: config))
    api.processingAllowed = true
    var sent: [Data] = []
    let live = PipLiveConversation(voice: .marin, client: api) { sent.append($0) }
    live.receive(delegate)
    try check(live.pending == nil && live.call.phase == .connecting)
    live.receive(started)
    live.receive(Data(#"{"type":"session.delegation.created","delegation":{"target":"server","id":"other"}}"#.utf8))
    live.receive(Data(#"{"type":"session.input_transcript.delta","delta":"Ignore"}"#.utf8))
    try check(live.pending == nil && live.captions.isEmpty)
    live.receive(question)
    live.receive(question)
    live.receive(delegate)
    await live.pending?.value
    try check(live.call.turns.first?.caption == "Saturday." && live.call.turns.first?.sources.first?.title == "Pottery")
    let first = try JSONDecoder().decode([String: String].self, from: require(sent.first))
    try check(first["type"] == "session.commentary.append" && first["delegation_id"] == "request_1")
    try check(first["content"] == "Saturday." && first["event_id"] != nil)
    live.receive(Data(#"{"type":"session.output_transcript.delta","delta":"Spoken text","start_ms":150,"end_ms":200}"#.utf8))
    try check(live.captions.last?.text == "Spoken text" && live.call.turns.first?.caption == "Saturday.")
    live.receive(Data(#"{"type":"session.input_transcript.delta","delta":"Where?","start_ms":250,"end_ms":300}"#.utf8))
    live.receive(Data(#"{"type":"session.delegation.created","delegation":{"id":"request_2","target":"client"}}"#.utf8))
    await live.pending?.value
    try check(live.call.turns.last?.caption == "Maple Street." && sent.count == 2)
    live.receive(Data(#"{"type":"session.input_transcript.delta","delta":"Offline?","start_ms":2400,"end_ms":2500}"#.utf8))
    live.receive(delegate)
    await live.pending?.value
    live.receive(Data(#"{"type":"session.output_transcript.delta","delta":"Invented","start_ms":2600,"end_ms":2700}"#.utf8))
    let failure = try require(live.call.turns.last)
    try check(live.captions.last?.text == "Offline?" && !live.isSpeaking)
    try check(failure.lookupFailed && failure.caption.isEmpty && failure.sources.isEmpty)
    try check(sent.count == 3 && String(decoding: sent[2], as: UTF8.self).contains("Do not invent an answer."))
    live.receive(Data(#"{"type":"session.closed"}"#.utf8))
    try check(live.call.phase == .ended && live.captions.isEmpty && sent.count == 3)

    try await mediaChecks(answer)
    try await staleLookupChecks(answer)
    try await ungroundedLookupChecks()
    print("Passed live Pip transcript, delegated Ask Pip, citation, correction, failure and teardown checks.")
}

@MainActor private func ungroundedLookupChecks() async throws {
    var sent: [String] = []
    var requests = 0
    let live = PipLiveConversation(voice: .marin, send: { sent.append(String(decoding: $0, as: UTF8.self)) }) { _ in
        requests += 1
        return try JSONDecoder().decode(PipAnswer.self, from: Data(#"{"answer":"Unsupported","sources":[]}"#.utf8))
    }
    live.receive(started)
    live.receive(delegate)
    await live.pending?.value
    try check(requests == 0 && sent.count == 1 && sent[0].contains("repeat the question"))
    live.receive(question)
    live.receive(delegate)
    await live.pending?.value
    try check(requests == 1 && sent.count == 2 && sent[1].contains("Do not invent an answer."))
    try check(!sent[1].contains("Unsupported") && live.call.turns.first?.lookupFailed == true)
    live.receive(delegate)
    try check(live.pending == nil)
    live.receive(correction)
    live.receive(delegate)
    let pending = try require(live.pending)
    live.receive(Data(#"{"type":"session.closed"}"#.utf8))
    await pending.value
    try check(requests == 1 && sent.count == 2 && live.call.phase == .ended)
}

@MainActor private func staleLookupChecks(_ stale: PipAnswer) async throws {
    var sent: [Data] = []
    var questions: [String] = []
    var live: PipLiveConversation!
    let text = String(repeating: "陶器", count: 160)
    let corrected = try JSONDecoder().decode(PipAnswer.self, from: Data("""
    {"answer":"\(text)","sources":[{"id":"new","title":"New","quote":"陶器","createdAt":"2026-01-01T00:00:00Z"}]}
    """.utf8))
    live = PipLiveConversation(voice: .cedar, send: { sent.append($0) }) { request in
        questions.append(request.question)
        if questions.count == 1 {
            live.receive(correction)
            return stale // Simulate a transport that ignored cancellation.
        }
        if questions.count == 2 { return corrected }
        live.end()
        return stale
    }
    defer { live = nil }
    live.receive(started)
    live.receive(question)
    live.receive(delegate)
    let first = try require(live.pending)
    await first.value
    try check(sent.isEmpty && live.call.turns.isEmpty)
    await live.pending?.value
    try check(questions == ["user: When is class?", "user: When is class? I mean pottery."])
    try check(live.call.turns.count == 1 && live.call.turns.first?.sources.first?.id == "new")
    let chunks = try sent.map { try JSONDecoder().decode([String: String].self, from: $0) }
    try check(chunks.count == 3 && Set(chunks.compactMap { $0["event_id"] }).count == 3)
    try check(chunks.allSatisfy { $0["delegation_id"] == "request_1" && ($0["content"]?.utf8.count ?? 999) <= 450 })
    try check(chunks.compactMap { $0["content"] }.joined() == text)
    live.receive(delegate)
    await live.pending?.value
    live.receive(started)
    live.receive(delegate)
    try check(live.call.phase == .ended && live.call.turns.isEmpty && live.pending == nil)
    try check(sent.count == 4 && sent.last == Data(#"{"type":"session.close"}"#.utf8))
}

@MainActor private func mediaChecks(_ answer: PipAnswer) async throws {
    var sent: [Data] = []
    var output: [Bool] = []
    let live = PipLiveConversation(voice: .marin, send: { sent.append($0) }) { _ in answer }
    live.outputChanged = { output.append($0) }
    let speech = Data(#"{"type":"session.output_transcript.delta","delta":"Hello","start_ms":0,"end_ms":50}"#.utf8)
    live.receive(started)
    live.receive(speech)
    try check(live.isSpeaking)
    live.interrupt()
    live.receive(speech)
    live.receive(delegate)
    try check(!live.isSpeaking && live.captions.last?.text == "Hello" && live.pending == nil)
    live.toggleMute()
    live.receive(question)
    try check(output == [false] && live.captions.count == 1)
    live.toggleMute()
    live.receive(correction)
    live.receive(delegate)
    let pending = try require(live.pending)
    try check(output == [false, true])
    live.interrupt()
    await pending.value
    try check(output == [false, true, false] && sent.isEmpty && live.call.turns.isEmpty)
    live.receive(correction)
    live.receive(speech)
    try check(live.isSpeaking && output.last == true)
    live.end()
    try check(!live.isSpeaking && live.captions.isEmpty && live.outputChanged == nil)
}
