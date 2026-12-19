import Foundation

public struct TimelineMemo: Decodable, Sendable {
    public let id: String
    public let createdAt: String
    public let unfinished: Bool
}

public struct MemoFirefly: Identifiable, Sendable, Equatable {
    public let id: String
    public let x: Double
    public let y: Double
    public let glow: Double
    public let unfinished: Bool

    fileprivate init(_ memo: TimelineMemo, age: TimeInterval) {
        id = memo.id
        unfinished = memo.unfinished
        glow = 1 - 0.6 * min(1, max(0, age) / (7 * 24 * 3600))

        // Match seeded() in src/lib/weeks.ts, independent of list order and Swift's random hash seed.
        var hash = id.utf16.reduce(UInt32(2166136261)) { ($0 ^ UInt32($1)) &* 16777619 }
        func next() -> Double {
            hash = (hash ^ (hash >> 15)) &* 2246822507
            hash = (hash ^ (hash >> 13)) &* 3266489909
            hash ^= hash >> 16
            return Double(hash) / 4294967296
        }
        x = next()
        y = next()
    }
}

public struct WeeklyJar: Identifiable, Sendable {
    public let id: Date
    public internal(set) var fireflies: [MemoFirefly]
    public var unfinishedCount: Int { fireflies.count(where: \.unfinished) }

    static func group(_ rows: [TimelineMemo], now: Date, timeZone: TimeZone) async -> [WeeklyJar] {
        var calendar = Calendar(identifier: .iso8601)
        calendar.timeZone = timeZone
        guard let current = calendar.dateInterval(of: .weekOfYear, for: now)?.start else { return [] }
        var weeks: [Date: [MemoFirefly]] = [current: []]
        var seen = Set<String>()
        for row in rows {
            guard let date = memoDate(row.createdAt),
                  let start = calendar.dateInterval(of: .weekOfYear, for: date)?.start,
                  seen.insert(row.id).inserted else { continue }
            weeks[min(current, start), default: []].append(MemoFirefly(row, age: now.timeIntervalSince(date)))
        }
        return weeks.keys.sorted(by: >).map { WeeklyJar(id: $0, fireflies: weeks[$0, default: []].reversed()) }
    }
}
