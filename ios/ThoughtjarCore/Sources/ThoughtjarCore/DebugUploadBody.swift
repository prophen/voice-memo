#if DEBUG
import Foundation

/// Leave the pipe open at the prefix boundary. URLSession can drain it, but
/// cannot read ahead into the rest of the recording, even on fast connections.
@MainActor package final class DebugUploadBody {
    package let input: InputStream
    private let output: OutputStream
    private let audio: Data
    private let prefixSize: Int
    private var retry: Timer?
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
        output.open()
        writeAvailable()
    }

    package func observe(sent: Int64) -> Bool {
        guard phase == .sendingPrefix, sent > 0, sent <= Int64(offset) else { return false }
        phase = .paused
        retry?.invalidate()
        retry = nil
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
        retry?.invalidate()
        retry = nil
        output.close()
    }

    private func writeAvailable() {
        guard phase == .sendingPrefix || phase == .resumed else { return }
        let limit = phase == .resumed ? audio.count : prefixSize
        while offset < limit && output.hasSpaceAvailable {
            let written = audio.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                output.write(bytes.bindMemory(to: UInt8.self).baseAddress! + offset,
                             maxLength: min(limit - offset, 16 * 1024))
            }
            guard written >= 0 else { close(); return }
            guard written > 0 else { break }
            offset += written
        }
        if finishedWriting { close(); return }
        guard offset < limit else { return }
        // A bound stream may not emit another space event after filling the
        // pipe. Recheck capacity only under backpressure, never while paused.
        let timer = Timer(timeInterval: 0.01, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.writeAvailable() }
        }
        retry = timer
        RunLoop.main.add(timer, forMode: .common)
    }
}

final class DebugUploadProgress: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var latest: DebugUploadBytes?
    var snapshot: DebugUploadBytes? { lock.withLock { latest } }
    private let report: @MainActor @Sendable (URLSessionTask, DebugUploadBytes) -> Void
    private let blockRedirects: Bool
    init(blockRedirects: Bool, report: @escaping @MainActor @Sendable (URLSessionTask, DebugUploadBytes) -> Void) {
        self.blockRedirects = blockRedirects
        self.report = report
    }

    // This task delegate takes precedence over the isolated session's delegate.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(blockRedirects ? nil : request)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let bytes = DebugUploadBytes(sent: totalBytesSent, expected: totalBytesExpectedToSend)
        // Completion can reach the main actor before the queued UI update.
        lock.withLock { latest = bytes }
        Task { @MainActor in report(task, bytes) }
    }
}
#endif
