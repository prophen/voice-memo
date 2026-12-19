import Foundation
import ThoughtjarCore

func reminderChecks() throws {
    let json = #"{"title":"Suggested","description":"Map, snacks; ticket\\pass\r\nTrain\rEND:VEVENT","suggestedTime":"Friday"}"#
    let suggestion = try JSONDecoder().decode(ReminderSuggestion.self, from: Data(json.utf8))
    try check(suggestion.suggestedTime == "Friday")
    var local = Calendar(identifier: .gregorian)
    local.timeZone = try require(TimeZone(identifier: "America/Los_Angeles"))
    let title = "Edited, " + String(repeating: "東京", count: 30)
    for (month, utc, end) in [(1, "20260116T173000Z", "20260116T180000Z"), (7, "20260716T163000Z", "20260716T170000Z")] {
        let date = try require(local.date(from: DateComponents(year: 2026, month: month, day: 16, hour: 9, minute: 30)))
        let data = suggestion.calendarFile(title: title, start: date)
        let file = try require(String(data: data, encoding: .utf8))
        try check(file.hasSuffix("END:VEVENT\r\nEND:VCALENDAR\r\n"))
        try check(file.components(separatedBy: "\r\n").allSatisfy { $0.utf8.count <= 75 })
        let unfolded = file.replacingOccurrences(of: "\r\n ", with: "")
        try check(unfolded.contains("DTSTART:\(utc)\r\nDTEND:\(end)"))
        let escaped = title.replacingOccurrences(of: ",", with: "\\,")
        try check(unfolded.contains("SUMMARY:\(escaped)\r\n"))
        try check(unfolded.contains(#"DESCRIPTION:Map\, snacks\; ticket\\pass\nTrain\nEND:VEVENT"#))
        try check(unfolded.contains("BEGIN:VALARM\r\nTRIGGER:-PT10M\r\nACTION:DISPLAY\r\nDESCRIPTION:\(escaped)\r\nEND:VALARM"))
    }
}
