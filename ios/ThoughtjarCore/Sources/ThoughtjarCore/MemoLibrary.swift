import Foundation
import Observation

public struct MemoFilter: Equatable, Sendable {
    public let search: String
    public let week: DateInterval?
    public var active: Bool { !search.isEmpty || week != nil }

    // SQLite LIKE distinguishes composed and decomposed spellings, unlike Swift String.
    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.week == rhs.week && lhs.search.utf8.elementsEqual(rhs.search.utf8)
    }

    public init(search: String = "", weekContaining date: Date? = nil, timeZone: TimeZone = .current) {
        self.search = search.trimmingCharacters(in: .whitespacesAndNewlines)
        var calendar = Calendar(identifier: .iso8601)
        calendar.timeZone = timeZone
        week = date.flatMap { calendar.dateInterval(of: .weekOfYear, for: $0) }
    }

    func queryItems(offset: Int) -> [URLQueryItem] {
        var items: [URLQueryItem] = []
        if offset > 0 { items.append(URLQueryItem(name: "offset", value: String(offset))) }
        if !search.isEmpty { items.append(URLQueryItem(name: "search", value: search)) }
        if let week {
            items.append(URLQueryItem(name: "from", value: week.start.ISO8601Format()))
            items.append(URLQueryItem(name: "to", value: week.end.ISO8601Format()))
        }
        return items
    }
}

public struct MemoFilterDraft {
    public var search: String
    public var weekOnly: Bool
    public var date: Date

    public init(_ applied: MemoFilter = MemoFilter()) {
        search = applied.search
        weekOnly = applied.week != nil
        date = applied.week?.start ?? Date()
    }

    public var filter: MemoFilter { MemoFilter(search: search, weekContaining: weekOnly ? date : nil) }

    public mutating func toggleJar(_ start: Date, applied: MemoFilter, timeZone: TimeZone = .current) -> MemoFilter {
        date = start
        weekOnly = applied.week?.start != start
        return MemoFilter(search: applied.search, weekContaining: weekOnly ? start : nil, timeZone: timeZone)
    }
}

public func memoDate(_ timestamp: String) -> Date? {
    (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(timestamp))
        ?? (try? Date.ISO8601FormatStyle().parse(timestamp))
}

public struct MemoDay: Identifiable, Sendable {
    public let id: Date?
    public fileprivate(set) var memos: [Memo]
}

@MainActor @Observable public final class MemoLibrary {
    public private(set) var filter = MemoFilter()
    public private(set) var loading = false
    public private(set) var failed = false
    public private(set) var deletedIDs = Set<UUID>()
    private var page: MemoPage?
    private var offset = 0
    private var unfiltered: (page: MemoPage?, offset: Int)?
    private var request = UUID()
    private var timelineRequest = UUID()
    public private(set) var jars: [WeeklyJar] = []
    public private(set) var timelineFailed = false

    public init() {}
    public var memos: [Memo] { page?.memos ?? [] }
    public var hasMore: Bool { page?.hasMore == true }
    public var state: MemoLibraryState {
        // A page can contain only tombstones while older matches remain.
        if hasMore { return .populated }
        return MemoLibraryState(page: page, refreshFailed: failed)
    }

    // Keep the server cursor independent of the smaller pages shown on iPhone.
    private let pageSize = 10
    public private(set) var pageIndex = 0
    public var lastLoadedIndex: Int { max(0, memos.count - 1) / pageSize }
    public var canAdvance: Bool { pageIndex < lastLoadedIndex || hasMore }
    public var currentPageNeedsMore: Bool { hasMore && memos.count < (pageIndex + 1) * pageSize }
    public var needsMoreForNextPage: Bool { hasMore && memos.count < (pageIndex + 2) * pageSize }

    public func previousPage() {
        pageIndex = max(0, pageIndex - 1)
    }

    public func nextPage() {
        pageIndex = min(pageIndex + 1, lastLoadedIndex)
    }

    public func days(currentPageOnly: Bool = false, calendar: Calendar = .current) -> [MemoDay] {
        var groups: [MemoDay] = []
        var indices: [Date?: Int] = [:]
        let rows = currentPageOnly ? memos.dropFirst(pageIndex * pageSize).prefix(pageSize) : memos[...]
        for memo in rows {
            let day = memoDate(memo.createdAt).map { calendar.startOfDay(for: $0) }
            if let index = indices[day] {
                groups[index].memos.append(memo)
            } else {
                indices[day] = groups.count
                groups.append(MemoDay(id: day, memos: [memo]))
            }
        }
        return groups
    }

    public func reset() {
        timelineRequest = UUID()
        jars = []
        timelineFailed = false
        request = UUID()
        filter = MemoFilter()
        deletedIDs = []
        pageIndex = 0
        page = nil
        offset = 0
        unfiltered = nil
        loading = false
        failed = false
    }

    public func remove(_ id: UUID) {
        deletedIDs.insert(id)
        excludeDeletedFireflies()
        if page != nil {
            request = UUID()
            loading = false
        }
        let matches: (Memo) -> Bool = { UUID(uuidString: $0.id) == id }
        if memos.contains(where: matches) {
            page?.memos.removeAll(where: matches)
            pageIndex = min(pageIndex, lastLoadedIndex)
            offset -= 1
        }
        if unfiltered?.page?.memos.contains(where: matches) == true {
            unfiltered?.page?.memos.removeAll(where: matches)
            unfiltered?.offset -= 1
        }
    }

    private func excludeDeletedFireflies() {
        guard !deletedIDs.isEmpty, let current = jars.first?.id else { return }
        for index in jars.indices {
            jars[index].fireflies.removeAll { fly in
                UUID(uuidString: fly.id).map(deletedIDs.contains) == true
            }
        }
        jars.removeAll { $0.id != current && $0.fireflies.isEmpty }
    }

    public func loadTimeline(now: Date = Date(), timeZone: TimeZone = .current,
                             fetch: @MainActor () async throws -> [TimelineMemo]) async throws {
        let current = UUID()
        timelineRequest = current
        do {
            let result = try await WeeklyJar.group(fetch(), now: now, timeZone: timeZone)
            guard current == timelineRequest else { return }
            jars = result
            excludeDeletedFireflies()
            timelineFailed = false
        } catch {
            guard current == timelineRequest else { return }
            timelineFailed = true
            throw error
        }
    }

    public func load(filter next: MemoFilter, more: Bool = false,
                     fetch: @MainActor (MemoFilter, Int) async throws -> MemoPage) async throws {
        if more && (loading || !hasMore || next != filter) { return }
        if next != filter {
            pageIndex = 0
            // Keep the last unfiltered snapshot available when clearing filters offline.
            if !filter.active { unfiltered = (page, offset) }
            page = next.active ? nil : unfiltered?.page
            offset = next.active ? 0 : unfiltered?.offset ?? 0
            if !next.active { unfiltered = nil }
            filter = next
        }

        let current = UUID()
        request = current
        loading = true
        failed = false
        defer { if current == request { loading = false } }

        // Refresh the loaded depth atomically. Offset counts server rows, not unique IDs.
        let depth = offset
        var cursor = more ? offset : 0
        var rows = more ? memos : []
        var seen = Set(rows.map(\.id))
        do {
            while true {
                let result = try await fetch(next, cursor)
                guard current == request else { return }
                if result.hasMore && result.memos.isEmpty { throw URLError(.badServerResponse) }
                cursor += result.memos.count
                for memo in result.memos where seen.insert(memo.id).inserted {
                    if let id = UUID(uuidString: memo.id), deletedIDs.contains(id) { continue }
                    rows.append(memo)
                }
                if more || !result.hasMore || cursor >= depth {
                    page = MemoPage(memos: rows, hasMore: result.hasMore)
                    pageIndex = min(pageIndex, lastLoadedIndex)
                    offset = cursor
                    return
                }
            }
        } catch {
            guard current == request else { return }
            failed = true
            throw error
        }
    }
}
