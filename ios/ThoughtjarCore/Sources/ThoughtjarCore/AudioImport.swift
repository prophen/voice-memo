import Foundation
import AVFoundation
import AudioToolbox

public enum RecordingFormat: String, Codable, Sendable, CaseIterable {
    case m4a, mp3, wav, ogg, webm

    public var contentType: String {
        switch self {
        case .m4a: "audio/mp4"
        case .mp3: "audio/mpeg"
        case .wav: "audio/wav"
        case .ogg: "audio/ogg"
        case .webm: "audio/webm"
        }
    }
}

public struct AudioImport: Sendable {
    static let maxBytes = 15 * 1024 * 1024
    static let maxDurationMs = 900_000
    let original: Data
    let format: RecordingFormat
    let durationMs: Int

    public enum Failure: LocalizedError {
        case size, duration, invalid, inaccessible
        public var errorDescription: String? {
            switch self {
            case .size: "Choose a nonempty audio file up to 15 MB."
            case .duration: "Choose audio up to 15 minutes long."
            case .invalid: "Can’t read this audio. Choose MP3, M4A, WAV or mono/stereo Opus in Ogg or WebM. For other codecs, export as M4A first."
            case .inaccessible: "Can’t open this file. Download it in Files and try again."
            }
        }
    }

    public static func read(_ url: URL) async throws -> Self {
        let ext = url.pathExtension.lowercased()
        guard url.isFileURL, let format = RecordingFormat(rawValue: ext == "opus" ? "ogg" : ext) else {
            throw Failure.invalid
        }
        let original = try snapshot(url)
        do {
            let duration = try await decode(original, format: format)
            return Self(original: original, format: format, durationMs: duration)
        } catch let failure as Failure { throw failure }
        catch is CancellationError { throw CancellationError() }
        catch { throw Failure.invalid }
    }

    private static func snapshot(_ url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        var result: Result<Data, Error> = .failure(Failure.inaccessible)
        var error: NSError?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &error) { source in
            result = Result {
                let values = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                guard values.isRegularFile == true else { throw Failure.inaccessible }
                guard let size = values.fileSize, (1...maxBytes).contains(size) else { throw Failure.size }
                let handle = try FileHandle(forReadingFrom: source)
                defer { try? handle.close() }
                guard let data = try handle.read(upToCount: size + 1), data.count == size else { throw Failure.inaccessible }
                return data
            }
        }
        guard error == nil else { throw Failure.inaccessible }
        return try result.get()
    }

    private static func decode(_ original: Data, format: RecordingFormat) async throws -> Int {
        let opus = format == .webm || format == .ogg
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(opus ? "caf" : format.rawValue)
        defer { try? FileManager.default.removeItem(at: url) }
        if opus {
            let magic: [UInt8] = format == .webm ? [0x1a, 0x45, 0xdf, 0xa3] : Array("OggS".utf8)
            guard original.starts(with: magic) else { throw Failure.invalid }
            try WebMPlayback.prepare(original, requireWebMHeader: true).write(to: url)
        } else {
            try original.write(to: url)
            try verifyContainer(url, format: format)
            if format == .m4a {
                let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
                let tracks = try await asset.load(.tracks)
                let duration = try await asset.load(.duration)
                guard duration.seconds.isFinite, duration.seconds > 0 else { throw Failure.invalid }
                guard duration.seconds <= 900 else { throw Failure.duration }
                guard tracks.filter({ $0.mediaType == .audio }).count == 1,
                      !tracks.contains(where: { $0.mediaType == .video }) else { throw Failure.invalid }
            }
        }

        // Decode in bounded chunks: metadata alone can describe damaged or truncated audio.
        let file = try AVAudioFile(forReading: url)
        let rate = file.processingFormat.sampleRate
        let expected = file.length
        guard rate.isFinite, rate > 0, expected > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096)
        else { throw Failure.invalid }
        var frames: AVAudioFramePosition = 0
        // AVAudioFile can throw instead of returning zero on a read past EOF.
        while frames < expected {
            try Task.checkCancellation()
            let count = AVAudioFrameCount(min(4096, expected - frames))
            try file.read(into: buffer, frameCount: count)
            guard buffer.frameLength > 0 else { throw Failure.invalid }
            frames += AVAudioFramePosition(buffer.frameLength)
            guard Double(frames) <= rate * 900 else { throw Failure.duration }
        }
        return max(1, Int((Double(frames) / rate * 1000).rounded()))
    }

    private static func verifyContainer(_ url: URL, format: RecordingFormat) throws {
        var handle: AudioFileID?
        guard AudioFileOpenURL(url as CFURL, .readPermission, 0, &handle) == noErr, let handle else { throw Failure.invalid }
        defer { AudioFileClose(handle) }
        var type: AudioFileTypeID = 0
        var size = UInt32(MemoryLayout.size(ofValue: type))
        guard AudioFileGetProperty(handle, kAudioFilePropertyFileFormat, &size, &type) == noErr else { throw Failure.invalid }
        switch (format, type) {
        case (.mp3, kAudioFileMP3Type), (.wav, kAudioFileWAVEType),
             (.m4a, kAudioFileM4AType), (.m4a, kAudioFileMPEG4Type): return
        default: throw Failure.invalid
        }
    }
}
