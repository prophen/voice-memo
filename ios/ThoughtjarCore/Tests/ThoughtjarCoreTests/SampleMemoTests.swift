import Foundation
import ThoughtjarCore

func sampleMemoChecks() throws {
    let fixture = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .appendingPathComponent("../../../Thoughtjar/sample-memo.json").standardizedFileURL
    let sample = try JSONDecoder().decode(SampleMemo.self, from: Data(contentsOf: fixture))
    try check(sample.currentLine(at: 0) == nil)
    try check(sample.currentLine(at: 19.98)?.text == sample.pullQuote)
    try check(sample.currentLine(at: 20)?.text == sample.pullQuote)
    try check(sample.currentLine(at: 1.16)?.text == "Okay, so the bakery thing again.")
    try check(sample.currentLine(at: Double(sample.durationMs) / 1000)?.text == "Saturday market first.")
    print("Passed sample decoding and transcript timing checks (no audio playback).")
}
