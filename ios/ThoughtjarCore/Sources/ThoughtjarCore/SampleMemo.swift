import Foundation

/// Read-only landing example, separate from account memos and local recordings.
public struct SampleMemo: Decodable, Sendable {
    public struct Line: Decodable, Sendable {
        public let start: Double
        public let text: String
    }
    public let title, summary, pullQuote, mood, energy: String
    public let tags: [String]
    public let lines: [Line]
    public let durationMs: Int

    public static let bundled: SampleMemo? = {
        guard let url = Bundle.main.url(forResource: "sample-memo", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(SampleMemo.self, from: data)
    }()

    public func currentLine(at seconds: Double) -> Line? {
        lines.last { $0.start <= seconds }
    }
}
