import Foundation

public enum PlaybackFailure: Error {
    case preparation

    public static func message(for error: Error) -> String {
        if error is APIError || error is URLError || error is WebMPlayback.Failure {
            return error.localizedDescription
        }
        return "Playback couldn’t start. Check your audio output and try again. Your original is preserved."
    }
}
