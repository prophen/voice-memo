import Foundation
import ThoughtjarCore

func pipCallChecks(answer: PipAnswer) throws {
    var call = PipCall()
    call.start(voice: "Marin")
    let session = call.session!
    call.ask("Too early", session: session)
    try check(call.phase == .connecting && call.turns.isEmpty)
    call.connected(session)
    call.toggleMute()
    call.ask("Muted", session: session)
    try check(call.phase == .listening && call.turns.isEmpty)
    call.toggleMute()
    call.ask("When?", session: session)
    let old = call.turns.last!.id
    call.ask("Which train?", session: session)
    let current = call.turns.last!.id
    call.resolved(answer, turn: old)
    try check(call.phase == .thinking && call.turns.count == 1)
    call.resolved(nil, turn: current)
    call.resolved(answer, turn: current)
    call.caption("Invented", turn: current, finished: true)
    try check(call.phase == .listening && call.turns.last!.lookupFailed && call.turns.last!.caption.isEmpty)
    call.ask("Try again", session: session)
    let interrupted = call.turns.last!.id
    call.resolved(answer, turn: interrupted)
    call.minimized = true
    call.caption("On", turn: interrupted, finished: false)
    try check(call.phase == .speaking && call.turns.last!.sources.first?.title == "Trip")
    call.interrupt()
    call.caption("Late", turn: interrupted, finished: true)
    try check(call.turns.last?.caption == "On" && call.turns.last?.sources.first?.title == "Trip")
    call.ask("Follow up", session: session)
    let next = call.turns.last!.id
    call.resolved(answer, turn: next)
    call.caption("Late", turn: interrupted, finished: true)
    try check(call.phase == .speaking && call.turns.last!.caption.isEmpty)
    call.caption(answer.answer, turn: next, finished: true)
    call.start(voice: "Cedar")
    try check(call.phase == .listening && call.voice == "Marin" && call.minimized)
    call.fail("Offline", session: session)
    try check(call.phase == .failed("Offline") && call.session == nil && !call.minimized)
    call.start(voice: "Cedar")
    call.connected(session)
    call.fail("Late", session: session)
    try check(call.phase == .connecting && call.voice == "Cedar")
    let retry = call.session!
    call.connected(retry)
    call.ask("Pending", session: retry)
    let pending = call.turns.last!.id
    call.end()
    call.resolved(answer, turn: pending)
    try check(call.phase == .ended && call.turns.isEmpty && !call.muted)
    print("Passed Pip call checks.")
}
