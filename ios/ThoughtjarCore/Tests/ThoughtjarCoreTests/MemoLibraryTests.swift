import Foundation
import ThoughtjarCore

private final class LibraryProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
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
    try await library.load(filter: combined, more: true) { filter, offset in
        try check(filter == combined && offset == 50)
        return try libraryPage(49..<99, more: true)
    }
    try await library.load(filter: combined, more: true) { _, offset in
        try check(offset == 100)
        return try libraryPage(99..<102, more: false)
    }
    try check(!library.failed && !library.hasMore && library.memos.map(\.id) == (0..<102).map { String($0) })
    try check(library.days(calendar: calendar).map { $0.memos.count } == [51, 51])
    do {
        try await library.load(filter: combined) { _, offset in
            if offset == 0 { return try libraryPage(1..<51, more: true) }
            throw URLError(.timedOut)
        }
        throw CheckFailure("Expected failed refresh")
    } catch is URLError {}
    try check(library.memos.count == 102 && library.memos.first?.id == "0")
    try await library.load(filter: monday) { _, _ in empty }
    try check(library.state == .empty && library.filter.active && !library.hasMore)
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
