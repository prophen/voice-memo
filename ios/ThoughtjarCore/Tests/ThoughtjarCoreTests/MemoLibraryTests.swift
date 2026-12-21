import Foundation
import ThoughtjarCore

private final class LibraryProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        if request.httpMethod == "GET", url.path == "/api/mobile/v1/memos/timeline",
           url.query == nil, request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic" {
            let json = """
            [
              {"id":"ready","createdAt":"2026-03-09T07:00:00.000Z","unfinished":false},
              {"id":"00000000-0000-4000-8000-000000000001","createdAt":"2026-03-09T06:59:59.999Z","unfinished":true},
              {"id":"old","createdAt":"2026-02-10T12:00:00Z","unfinished":false}
            ]
            """
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(json.utf8))
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        guard request.httpMethod == "GET", url.path == "/api/mobile/v1/memos",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic",
              url.query?.contains("+") != true,
              query == nil || query == [
                URLQueryItem(name: "offset", value: "50"),
                URLQueryItem(name: "search", value: "C++ & 100% #é"),
                URLQueryItem(name: "from", value: "2026-03-02T08:00:00Z"),
                URLQueryItem(name: "to", value: "2026-03-09T07:00:00Z")
              ] else {
            client?.urlProtocol(self, didFailWithError: CheckFailure("Unexpected memo list query"))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        let json = query == nil ? #"{"memos":[],"hasMore":false}"# : #"{"memos":[{"id":"match","createdAt":"2026-03-08T12:00:00Z","status":"ready","durationMs":1,"canRetry":false}],"hasMore":false}"#
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

private func libraryPage(_ ids: Range<Int>, more: Bool) throws -> MemoPage {
    let rows = ids.map { id in
        let date = id < 51 ? "2026-03-08T08:00:00.000Z" : "2026-03-08T07:59:59Z"
        return #"{"id":"\#(id)","createdAt":"\#(date)","status":"ready","durationMs":1,"canRetry":false}"#
    }
    let json = #"{"memos":[\#(rows.joined(separator: ","))],"hasMore":\#(more)}"#
    return try JSONDecoder().decode(MemoPage.self, from: Data(json.utf8))
}

@MainActor func memoLibraryChecks() async throws {
    let zone = try require(TimeZone(identifier: "America/Los_Angeles"))
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let sunday = try require(memoDate("2026-03-09T06:59:59Z"))
    let combined = MemoFilter(search: " C++ & 100% #é  ", weekContaining: sunday, timeZone: zone)
    let spring = try require(combined.week)
    try jarSearchChecks(week: spring, zone: zone)
    try check(spring.duration == 167 * 3600)
    let monday = MemoFilter(weekContaining: spring.end, timeZone: zone)
    try check(monday.week?.start == spring.end)
    let fall = MemoFilter(weekContaining: memoDate("2026-11-01T09:30:00Z"), timeZone: zone)
    try check(fall.week?.duration == 169 * 3600)

    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [LibraryProtocol.self]
    let session = URLSession(configuration: config)
    defer { session.invalidateAndCancel() }
    let api = try APIClient(baseURL: URL(string: "https://library.invalid")!, token: "synthetic", session: session)
    let empty = try await api.list(filter: MemoFilter(search: "  "))
    let match = try await api.list(filter: combined, offset: 50)
    try check(empty.memos.isEmpty && match.memos.first?.id == "match")

    let library = MemoLibrary()
    try await weeklyJarChecks(api: api, zone: zone, spring: spring, fall: try require(fall.week))
    let composed = MemoFilter(search: "café")
    let decomposed = MemoFilter(search: "cafe\u{301}")
    try await library.load(filter: composed) { _, _ in match }
    try await library.load(filter: decomposed) { _, _ in try libraryPage(0..<50, more: true) }
    try await library.load(filter: library.filter, more: true) { filter, offset in
        try check(filter.search.utf8.elementsEqual(decomposed.search.utf8) && offset == 50)
        return empty
    }

    let all = MemoFilter()
    try await library.load(filter: all) { _, _ in match }
    try await library.load(filter: combined) { filter, offset in
        try check(filter == combined && offset == 0)
        return try libraryPage(0..<50, more: true)
    }
    do {
        try await library.load(filter: combined, more: true) { _, _ in throw URLError(.notConnectedToInternet) }
        throw CheckFailure("Expected failed pagination")
    } catch is URLError {}
    try check(library.failed && library.memos.count == 50 && library.hasMore)
    for _ in 0..<4 { library.nextPage() }
    try check(library.canAdvance && library.needsMoreForNextPage)
    try await library.load(filter: combined, more: true) { filter, offset in
        try check(filter == combined && offset == 50)
        return try libraryPage(49..<99, more: true)
    }
    try check(!library.needsMoreForNextPage)
    for _ in 0..<4 { library.nextPage() }
    // One overlapping server row leaves only nine cached memos for the next screen.
    try check(library.pageIndex == 8 && library.needsMoreForNextPage)
    try check(!library.currentPageNeedsMore)
    library.nextPage()
    try check(library.pageIndex == 9 && library.currentPageNeedsMore)
    try await library.load(filter: combined, more: true) { _, offset in
        try check(offset == 100)
        return try libraryPage(99..<102, more: false)
    }
    try check(library.pageIndex == 9 && !library.currentPageNeedsMore)
    try check(library.days(currentPageOnly: true).flatMap { $0.memos }.last?.id == "99")
    for _ in 0..<9 { library.previousPage() }
    try check(!library.failed && !library.hasMore && library.memos.map(\.id) == (0..<102).map { String($0) })
    try check(library.days(calendar: calendar).map { $0.memos.count } == [51, 51])
    for index in 0...10 {
        let days = library.days(currentPageOnly: true, calendar: calendar)
        let expected = (index * 10)..<min(index * 10 + 10, 102)
        try check(days.flatMap { $0.memos }.map(\.id) == expected.map { String($0) })
        try check(library.canAdvance == (index < 10))
        library.nextPage()
    }
    try check(library.pageIndex == 10)
    library.previousPage()
    try check(library.pageIndex == 9)
    do {
        try await library.load(filter: combined) { _, offset in
            if offset == 0 { return try libraryPage(1..<51, more: true) }
            throw URLError(.timedOut)
        }
        throw CheckFailure("Expected failed refresh")
    } catch is URLError {}
    try check(library.memos.count == 102 && library.memos.first?.id == "0")
    try await library.load(filter: monday) { _, _ in empty }
    try check(library.state == .empty && library.filter.active && !library.hasMore && library.pageIndex == 0)
    do {
        try await library.load(filter: all) { _, _ in throw URLError(.notConnectedToInternet) }
    } catch is URLError {}
    try check(library.failed && library.memos.first?.id == "match" && !library.filter.active)
    do {
        try await library.load(filter: combined) { _, _ in throw URLError(.timedOut) }
    } catch is URLError {}
    try check(library.state == .unavailable && library.memos.isEmpty)
    try await library.load(filter: combined) { _, _ in
        library.reset()
        try await library.load(filter: all) { _, _ in empty }
        return match
    }
    try check(library.state == .empty && !library.filter.active && !library.failed && !library.loading)

    let id = UUID()
    let stale = try JSONDecoder().decode(MemoPage.self, from: Data(
        #"{"memos":[{"id":"\#(id.uuidString.lowercased())","createdAt":"2026-03-08T12:00:00Z","status":"ready","durationMs":1,"canRetry":false}],"hasMore":true}"#.utf8))
    try await library.load(filter: all) { _, _ in stale }
    try await library.load(filter: combined) { _, _ in stale }
    library.remove(id)
    try check(library.memos.isEmpty && library.deletedIDs.contains(id))
    do {
        try await library.load(filter: all) { _, _ in throw URLError(.notConnectedToInternet) }
    } catch is URLError {}
    try check(library.memos.isEmpty)
    try await library.load(filter: all) { _, _ in stale }
    try check(library.memos.isEmpty && library.hasMore)
    try await library.load(filter: all, more: true) { _, offset in
        try check(offset == 1)
        return match
    }
    try check(library.memos.map(\.id) == ["match"])
    library.reset()
    try check(library.deletedIDs.isEmpty)
}

private func jarSearchChecks(week: DateInterval, zone: TimeZone) throws {
    let applied = MemoFilter(search: "notes")
    var draft = MemoFilterDraft(applied)
    draft.search = "unsent edits"
    let selected = draft.toggleJar(week.start, applied: applied, timeZone: zone)
    try check(selected.search == "notes" && selected.week == week)
    try check(draft.search == "unsent edits" && draft.weekOnly && draft.date == week.start)

    draft.search = "another draft"
    let cleared = draft.toggleJar(week.start, applied: selected, timeZone: zone)
    try check(cleared == applied && cleared.week == nil)
    try check(!draft.weekOnly && draft.filter.search == "another draft")
}

@MainActor private func weeklyJarChecks(api: APIClient, zone: TimeZone, spring: DateInterval, fall: DateInterval) async throws {
    let library = MemoLibrary()
    let filter = MemoFilter(search: "notes", weekContaining: spring.start, timeZone: zone)
    try await library.load(filter: filter) { _, _ in try libraryPage(0..<50, more: true) }
    let rows = try await api.timeline()
    try await library.loadTimeline(now: spring.end, timeZone: zone) { rows }
    try check(library.jars.count == 3 && library.jars[0].id == spring.end && library.jars[1].id == spring.start)
    try check(library.jars.map(\.unfinishedCount) == [0, 1, 0])
    let ready = try require(library.jars.first?.fireflies.first)
    try check(ready.id == "ready" && ready.glow == 1 && library.jars.last?.fireflies.first?.glow == 0.4)
    try check(ready.x == 0.8374090478755534 && ready.y == 0.815682829823345)
    try await library.loadTimeline(now: spring.end, timeZone: zone) { rows.reversed() + [rows[0]] }
    try check(library.jars.first?.fireflies == [ready])
    let halfway = spring.end.addingTimeInterval(3.5 * 24 * 3600)
    try await library.loadTimeline(now: halfway, timeZone: zone) { rows }
    let aged = try require(library.jars.first?.fireflies.first)
    try check(aged.glow == 0.7 && aged.x == ready.x && aged.y == ready.y)
    let deleted = try require(UUID(uuidString: rows[1].id))
    library.remove(deleted)
    try check(library.jars.count == 2)
    try await library.loadTimeline(now: spring.end, timeZone: zone) { rows }
    try check(library.jars.count == 2 && library.jars.last?.fireflies.first?.id == "old")
    do {
        try await library.loadTimeline { throw URLError(.notConnectedToInternet) }
        throw CheckFailure("Expected offline timeline failure")
    } catch is URLError {}
    try check(library.timelineFailed && library.jars.first?.fireflies == [ready])
    try check(library.filter == filter && library.memos.count == 50 && library.hasMore && !library.failed)

    let autumn = try JSONDecoder().decode([TimelineMemo].self, from: Data("""
    [
      {"id":"future","createdAt":"2026-12-01T00:00:00Z","unfinished":false},
      {"id":"monday","createdAt":"2026-11-02T08:00:00Z","unfinished":true},
      {"id":"sunday","createdAt":"2026-11-02T07:59:59Z","unfinished":false},
      {"id":"bad","createdAt":"invalid","unfinished":true}
    ]
    """.utf8))
    try await library.loadTimeline {
        try await library.loadTimeline(now: fall.end, timeZone: zone) { autumn }
        return rows
    }
    try check(!library.timelineFailed && library.jars.map(\.id) == [fall.end, fall.start])
    try check(library.jars[0].fireflies.map(\.id) == ["monday", "future"])
    try check(library.jars[1].fireflies.map(\.id) == ["sunday"])
    try await library.loadTimeline(now: fall.end, timeZone: zone) { [] }
    try check(library.jars.count == 1 && library.jars.first?.fireflies.isEmpty == true)
    try await library.loadTimeline {
        library.reset()
        return rows
    }
    try check(library.jars.isEmpty && !library.timelineFailed)
}
