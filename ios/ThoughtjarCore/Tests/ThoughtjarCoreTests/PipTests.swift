import Foundation
import ThoughtjarCore

@MainActor func pipChecks() async throws {
    let chat = PipConversation()
    let answer = try JSONDecoder().decode(PipAnswer.self, from: Data("""
    {"answer":"On Friday","sources":[{"id":"ac8e387f-fb89-4a4e-94e0-12c53658c953","title":"Trip","quote":"Train leaves Friday","createdAt":"2026-01-01T00:00:00Z"}]}
    """.utf8))
    try pipCallChecks(answer: answer)
    try await liveConversationChecks(answer: answer)
    try await pipSessionChecks()
    try await rewindChecks(answer)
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

@MainActor private func rewindChecks(_ answer: PipAnswer) async throws {
    let la = try require(TimeZone(identifier: "America/Los_Angeles"))
    let now = try Date("2026-03-09T07:00:00Z", strategy: .iso8601)
    let spring = RewindDay(now: now, zone: la)
    try check(spring.start == "2026-03-08T08:00:00.000Z" && spring.end == "2026-03-09T07:00:00.000Z")
    let before = RewindDay(now: now.addingTimeInterval(-1), zone: la)
    try check(before.end == spring.start)
    let fall = RewindDay(now: try Date("2026-11-02T20:00:00Z", strategy: .iso8601), zone: la)
    try check(fall.start == "2026-11-01T07:00:00.000Z" && fall.end == "2026-11-02T08:00:00.000Z")
    let chat = PipConversation()
    try await chat.refreshRewind(day: before) { _ in
        chat.updateDay(spring)
        return answer
    }
    try check(chat.rewind == nil && !chat.isRewinding)
    do {
        try await chat.refreshRewind(day: spring) { _ in throw URLError(.timedOut) }
        throw CheckFailure("Expected rewind error")
    } catch is URLError {}
    try check(chat.rewindFailure != nil)
    try await chat.refreshRewind(day: spring) { day in
        try check(day.timezone == la.identifier && day == spring)
        return answer
    }
    chat.updateDay(spring)
    try check(chat.rewind?.response.sources.first?.title == "Trip" && chat.rewindFailure == nil)
    chat.updateDay(RewindDay(now: now, zone: try require(TimeZone(identifier: "America/Vancouver"))))
    try check(chat.rewind == nil)
    try await chat.refreshRewind { _ in
        chat.reset()
        return answer
    }
    try check(chat.rewind == nil && !chat.isRewinding)
    try await chat.refreshRewind { _ in answer }
    chat.draft = "Unrelated question"
    try await chat.ask { _ in
        try JSONDecoder().decode(PipAnswer.self, from: Data(#"{"answer":"Unrelated answer","sources":[]}"#.utf8))
    }
    chat.draft = "Unsent follow-up"
    try await chat.reconcileLibrary(previous: [], current: [])
    try check(chat.rewind == nil && chat.draft == "Unsent follow-up")
    try check(chat.exchanges.first?.response.answer == "Unrelated answer")
    try await chat.refreshRewind { _ in answer }
    chat.sourceDeleted(answer.sources[0].id)
    try check(chat.rewind == nil && chat.exchanges.count == 1 && chat.draft == "Unsent follow-up")
    print("Passed Morning Rewind midnight, DST, timezone, refresh, account and deletion checks.")
}
