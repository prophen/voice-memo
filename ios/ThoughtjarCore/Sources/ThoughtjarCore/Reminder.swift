import Foundation

public struct ReminderSuggestion: Decodable, Sendable {
    public let title: String
    public let description: String
    public let suggestedTime: String?

    public func calendarFile(title: String, start: Date) -> Data {
        let stamp = DateFormatter()
        stamp.locale = Locale(identifier: "en_US_POSIX")
        stamp.calendar = Calendar(identifier: .gregorian)
        stamp.timeZone = TimeZone(secondsFromGMT: 0)
        stamp.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let summary = Self.escape(title)
        let lines = [
            "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Thoughtjar//Reminders//EN",
            "BEGIN:VEVENT", "UID:\(UUID().uuidString)@voice-memos",
            "DTSTAMP:\(stamp.string(from: Date()))",
            "DTSTART:\(stamp.string(from: start))",
            "DTEND:\(stamp.string(from: start.addingTimeInterval(30 * 60)))",
            "SUMMARY:\(summary)", "DESCRIPTION:\(Self.escape(description))",
            "BEGIN:VALARM", "TRIGGER:-PT10M", "ACTION:DISPLAY", "DESCRIPTION:\(summary)",
            "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""
        ]
        return Data(lines.map(Self.fold).joined(separator: "\r\n").utf8)
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: ",", with: "\\,")
            .replacingOccurrences(of: ";", with: "\\;")
    }

    // RFC 5545 counts the continuation space toward the 75-octet limit.
    private static func fold(_ line: String) -> String {
        var result = ""
        var length = 0
        for scalar in line.unicodeScalars {
            if length + scalar.utf8.count > 75 {
                result += "\r\n "
                length = 1
            }
            result.unicodeScalars.append(scalar)
            length += scalar.utf8.count
        }
        return result
    }
}
