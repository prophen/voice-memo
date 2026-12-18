import Foundation
import ThoughtjarCore

func playbackFailureChecks() throws {
    let initialization = NSError(domain: NSOSStatusErrorDomain, code: -50)
    for error in [PlaybackFailure.preparation, initialization] as [Error] {
        let message = PlaybackFailure.message(for: error)
        try check(message.contains("try again"))
        for claim in ["format", "WebM", "Ogg", "conversion"] {
            try check(!message.localizedCaseInsensitiveContains(claim))
        }
    }
    let known: [Error] = [APIError(status: 401, message: "Sign in again."), URLError(.timedOut),
                          WebMPlayback.Failure.unsupported, WebMPlayback.Failure.malformed]
    for error in known {
        try check(PlaybackFailure.message(for: error) == error.localizedDescription)
    }
}
