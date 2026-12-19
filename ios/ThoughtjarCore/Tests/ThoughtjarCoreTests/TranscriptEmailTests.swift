import Foundation
import ThoughtjarCore

func transcriptEmailChecks() throws {
    var email = TranscriptEmail()
    let address = "friend@example.invalid"
    try check(email.begin(to: "invalid", includeSummary: true) == nil)
    try check(email.state == .editing)
    let first = try require(email.begin(to: " \(address) ", includeSummary: true))
    try check(first.to == address && first.includeSummary && email.state == .sending)
    try check(email.begin(to: address, includeSummary: true) == nil)

    email.finish(error: URLError(.timedOut))
    try check(email.state == .failed("Delivery could not be confirmed."))
    let retry = try require(email.begin(to: "other@example.invalid", includeSummary: false))
    try check(retry == first)
    let data = try JSONEncoder().encode(retry)
    let body = try require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    try check(body["requestId"] as? String == first.requestId.uuidString)
    try check(body["to"] as? String == address && body["includeSummary"] as? Bool == true)
    email.finish(error: APIError(status: 429, message: "Already requested"))
    try check(email.state == .failed("Already requested"))
    try check(email.begin(to: address, includeSummary: true) == first)
    email.finish()
    try check(email.state == .sent && email.begin(to: address, includeSummary: true) == nil)

    email = TranscriptEmail()
    let next = try require(email.begin(to: address, includeSummary: false))
    try check(next.requestId != first.requestId && !next.includeSummary)
}
