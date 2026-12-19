import Foundation
import ThoughtjarCore

// Synthetic protocol for this experiment, not a provider event schema.
extension PipCall {
    private struct PeerEvent: Decodable {
        let type: String
        let turn: UUID?
        let result: PipAnswer?
        let text: String?
    }

    mutating func receive(_ data: Data, from sessionID: UUID) {
        guard session == sessionID,
              let event = try? JSONDecoder().decode(PeerEvent.self, from: data) else { return }
        switch event.type {
        case "session.started":
            connected(sessionID)
        case "answer.ready":
            guard let turn = event.turn, let result = event.result else { return }
            resolved(result, turn: turn)
        case "caption.partial", "caption.final":
            guard let turn = event.turn, let text = event.text else { return }
            caption(text, turn: turn, finished: event.type == "caption.final")
        case "session.close":
            end()
        default:
            break
        }
    }
}

enum SampleReply {
    static let started = #"{"type":"session.started"}"#
    static let close = #"{"type":"session.close"}"#

    static func packets(turn: UUID) -> [String] {
        [
            """
            {"type":"answer.ready","turn":"\(turn)","result":{"answer":"Your class starts Saturday at ten.","sources":[{"id":"sample","title":"Weekend plans","quote":"Saturday at ten, pottery at the studio.","createdAt":"2026-01-01T00:00:00Z"}]}}
            """,
            #"{"type":"caption.partial","turn":"\#(turn)","text":"Your class"}"#,
            #"{"type":"caption.partial","turn":"\#(turn)","text":"Your class starts Saturday"}"#,
            #"{"type":"caption.final","turn":"\#(turn)","text":"Your class starts Saturday at ten."}"#
        ]
    }
}
