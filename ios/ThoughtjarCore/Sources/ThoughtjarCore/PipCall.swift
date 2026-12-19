import Foundation

public struct PipSession: Decodable, Sendable {
    public struct Session: Decodable, Sendable { public let id: String }
    public struct Transport: Decodable, Sendable { public let sdp: String }
    public let session: Session
    public let transport: Transport
}

public struct PipCall {
    public enum Phase: Equatable {
        case ended, connecting, listening, thinking, speaking, failed(String)
    }

    public struct Turn: Identifiable {
        public let id: UUID
        public let question: String
        public fileprivate(set) var caption = ""
        public fileprivate(set) var sources: [PipAnswer.Source] = []
        public fileprivate(set) var lookupFailed = false
    }

    public private(set) var phase: Phase = .ended
    public private(set) var session: UUID?
    public private(set) var turns: [Turn] = []
    public private(set) var muted = false
    public private(set) var voice: String?
    public var minimized = false

    public init() {}

    public mutating func start(voice: String) {
        guard session == nil else { return }
        self = PipCall()
        session = UUID()
        self.voice = voice
        phase = .connecting
    }

    public mutating func connected(_ id: UUID) {
        guard session == id, phase == .connecting else { return }
        phase = .listening
    }

    public mutating func toggleMute() {
        guard session != nil else { return }
        muted.toggle()
    }

    public mutating func interrupt() {
        guard phase == .thinking || phase == .speaking else { return }
        if turns.last?.caption.isEmpty == true { turns.removeLast() }
        phase = .listening
    }

    public mutating func ask(_ question: String, session id: UUID) {
        guard session == id, !muted, phase != .connecting,
              !question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        interrupt()
        if turns.count == 12 { turns.removeFirst() }
        turns.append(Turn(id: UUID(), question: question))
        phase = .thinking
    }

    public mutating func resolved(_ answer: PipAnswer?, turn: UUID) {
        guard phase == .thinking, turns.last?.id == turn else { return }
        guard let answer, !answer.sources.isEmpty, !answer.answer.isEmpty else {
            turns[turns.count - 1].lookupFailed = true
            phase = .listening
            return
        }
        turns[turns.count - 1].sources = answer.sources
        phase = .speaking
    }

    public mutating func caption(_ text: String, turn: UUID, finished: Bool) {
        guard phase == .speaking, turns.last?.id == turn else { return }
        turns[turns.count - 1].caption = text
        if finished { phase = .listening }
    }

    public mutating func fail(_ message: String, session id: UUID) {
        guard session == id else { return }
        end()
        phase = .failed(message)
    }

    public mutating func end() {
        self = PipCall()
    }
}
