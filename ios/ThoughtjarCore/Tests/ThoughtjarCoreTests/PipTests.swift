import Foundation
import ThoughtjarCore

@MainActor func pipChecks() async throws {
    let chat = PipConversation()
    let answer = try JSONDecoder().decode(PipAnswer.self, from: Data("""
    {"answer":"On Friday","sources":[{"id":"ac8e387f-fb89-4a4e-94e0-12c53658c953","title":"Trip","quote":"Train leaves Friday","createdAt":"2026-01-01T00:00:00Z"}]}
    """.utf8))
    try pipCallChecks(answer: answer)
    chat.draft = "  "
    try check(!chat.canSend)
    chat.draft = String(repeating: "🚂", count: 1001)
    try check(chat.tooLong && !chat.canSend)
    for i in 0...12 {
        chat.draft = " When \(i)? "
        try await chat.ask { input in
            try check(chat.isAsking && !chat.canSend)
            try check(input.question == "When \(i)?" && input.timezone == TimeZone.current.identifier)
            try check(input.history.map(\.question) == (max(0, i-6)..<i).map { "When \($0)?" })
            if i > 0 {
                let data = try JSONEncoder().encode(input)
                let json = try require(JSONSerialization.jsonObject(with: data) as? [String: Any])
                let turns = try require(json["history"] as? [[String: Any]])
                try check(turns.last?["sourceIds"] as? [String] == [answer.sources[0].id])
                try check(turns.last?["answer"] as? String == "On Friday")
                try check(!String(decoding: data, as: UTF8.self).contains("Train leaves Friday"))
            }
            return answer
        }
        try check(chat.draft.isEmpty && !chat.isAsking)
    }
    try check(chat.exchanges.last?.response.sources.first?.quote == "Train leaves Friday")
    let library: Set = [answer.sources[0].id]
    try await chat.reconcileLibrary(previous: library, current: library)
    try await chat.reconcileLibrary(previous: library, current: []) { library.contains($0) }
    try check(chat.exchanges.count == 12)
    try await chat.reconcileLibrary(previous: library, current: [])
    try check(chat.exchanges.isEmpty)
    chat.draft = "Where?"
    do {
        try await chat.ask { _ in throw URLError(.notConnectedToInternet) }
        throw CheckFailure("Expected offline error")
    } catch is URLError {}
    try check(chat.failure != nil && chat.draft == "Where?" && chat.canSend)
    try await chat.ask { _ in
        chat.reset()
        chat.draft = "New account"
        return answer
    }
    try check(chat.exchanges.isEmpty && chat.failure == nil && chat.draft == "New account")
    try await chat.ask { input in
        try check(input.history.isEmpty)
        chat.reset()
        throw URLError(.userAuthenticationRequired)
    }
    try check(chat.failure == nil && chat.draft.isEmpty && !chat.isAsking)
    chat.draft = "When?"
    try await chat.ask { _ in
        try await chat.reconcileLibrary(previous: library, current: [])
        return answer
    }
    try check(chat.exchanges.isEmpty && !chat.isAsking)
    chat.draft = "Anything else?"
    try await chat.ask { _ in
        try JSONDecoder().decode(PipAnswer.self, from: Data(#"{"answer":"No matches","sources":[]}"#.utf8))
    }
    chat.draft = "When is my trip?"
    try await chat.ask { _ in answer }
    chat.draft = "Which train?"
    try await chat.ask { request in
        try check(request.history.map(\.question) == ["When is my trip?"])
        return answer
    }
    print("Passed Ask Pip history, source, input, retry and stale response checks.")
}
