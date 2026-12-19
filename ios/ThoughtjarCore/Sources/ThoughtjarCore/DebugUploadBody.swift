#if DEBUG
import Foundation

/// Leave the pipe open at the prefix boundary. URLSession can drain it, but
/// cannot read ahead into the rest of the recording, even on fast connections.
@MainActor package final class DebugUploadBody: NSObject, StreamDelegate {
    package let input: InputStream
    private let output: OutputStream
    private let audio: Data
    private let prefixSize: Int
    private var offset = 0
    private enum Phase { case sendingPrefix, paused, resumed, closed }
    private var phase = Phase.sendingPrefix
    package var finishedWriting: Bool { offset == audio.count }

    package init(audio: Data) throws {
        guard audio.count > 1 else { throw URLError(.zeroByteResource) }
        self.audio = audio
        prefixSize = min(audio.count / 2, 256 * 1024)
        var reader: InputStream?
        var writer: OutputStream?
        Stream.getBoundStreams(withBufferSize: 64 * 1024, inputStream: &reader, outputStream: &writer)
        guard let reader, let writer else { throw URLError(.cannotCreateFile) }
        input = reader
        output = writer
        super.init()
        output.delegate = self
        output.schedule(in: .main, forMode: .common)
        output.open()
    }

    package func observe(sent: Int64) -> Bool {
        guard phase == .sendingPrefix, sent == Int64(prefixSize), offset == prefixSize else { return false }
        phase = .paused
        return true
    }

    package func resume() {
        guard phase == .paused else { return }
        phase = .resumed
        writeAvailable()
    }

    package func close() {
        guard phase != .closed else { return }
        phase = .closed
        output.delegate = nil
        output.remove(from: .main, forMode: .common)
        output.close()
    }

    nonisolated package func stream(_ stream: Stream, handle event: Stream.Event) {
        // The writer is scheduled only on the main run loop.
        MainActor.assumeIsolated {
            switch event {
            case .hasSpaceAvailable: writeAvailable()
            case .errorOccurred, .endEncountered: close()
            default: break
            }
        }
    }

    private func writeAvailable() {
        guard phase != .closed else { return }
        let limit = phase == .resumed ? audio.count : prefixSize
        while offset < limit && output.hasSpaceAvailable {
            let written = audio.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                output.write(bytes.bindMemory(to: UInt8.self).baseAddress! + offset,
                             maxLength: min(limit - offset, 16 * 1024))
            }
            guard written >= 0 else { close(); return }
            guard written > 0 else { return }
            offset += written
        }
        if finishedWriting { close() }
    }
}

final class DebugUploadProgress: NSObject, URLSessionTaskDelegate, Sendable {
    private let report: @MainActor @Sendable (URLSessionTask, Int64) -> Void
    init(report: @escaping @MainActor @Sendable (URLSessionTask, Int64) -> Void) {
        self.report = report
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        Task { @MainActor in report(task, totalBytesSent) }
    }
}
#endif
