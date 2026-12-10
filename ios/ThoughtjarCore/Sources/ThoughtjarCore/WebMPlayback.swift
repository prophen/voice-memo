import Foundation

/// Rewraps browser Opus packets for Core Audio without re-encoding or persisting audio.
/// Deliberately supports mono/stereo, mapping-family-zero Opus with constant packet duration.
/// Other codecs/track layouts fail closed and leave the original untouched.
/// Container: developer.apple.com/library/archive/documentation/MusicAudio/Reference/CAFSpec/
/// Packet durations: RFC 6716 §3.1. Header/pre-skip: RFC 7845 §5.1.
/// Core Audio cookie fields are documented in WebKit's WebMAudioUtilitiesCocoa.mm.
public enum WebMPlayback {
    public enum Failure: Error, LocalizedError {
        case unsupported, malformed
        public var errorDescription: String? {
            "This recording could not be prepared for iPhone playback. Open Thoughtjar in a compatible browser to listen. Your original is preserved."
        }
    }

    public static func prepare(_ data: Data) throws -> Data {
        guard data.starts(with: [0x1a, 0x45, 0xdf, 0xa3]) else { return data }
        guard data.count <= 15 * 1024 * 1024 else { throw Failure.malformed }
        var reader = Reader(bytes: Array(data))
        try reader.parse()
        return try reader.caf()
    }

    private struct Reader {
        let bytes: [UInt8]
        var track: UInt64?
        var header: [UInt8] = []
        var packets: [Range<Int>] = []
        var frames = 0
        var totalFrames = 0
        var endTrim = 0
        var segments = 0

        func vint(_ cursor: inout Int, end: Int, identifier: Bool = false) throws -> (UInt64, Bool) {
            guard cursor < end, bytes[cursor] != 0 else { throw Failure.malformed }
            let length = bytes[cursor].leadingZeroBitCount + 1
            guard length <= (identifier ? 4 : 8), length <= end - cursor else { throw Failure.malformed }
            var value = UInt64(identifier ? bytes[cursor] : bytes[cursor] & (0xff >> length))
            cursor += 1
            for _ in 1..<length { value = (value << 8) | UInt64(bytes[cursor]); cursor += 1 }
            return (value, !identifier && value == (UInt64(1) << (7 * length)) - 1)
        }
        func number(_ range: Range<Int>) throws -> UInt64 {
            guard !range.isEmpty, range.count <= 8 else { throw Failure.malformed }
            return range.reduce(0) { ($0 << 8) | UInt64(bytes[$1]) }
        }
        mutating func parse() throws {
            var cursor = 0
            try elements(&cursor, end: bytes.count, parent: 0)
            guard segments == 1, track != nil, !packets.isEmpty else { throw Failure.unsupported }
        }
        // Unknown lengths are permitted only for Segment and Cluster, as used by MediaRecorder.
        mutating func elements(_ cursor: inout Int, end: Int, parent: UInt64) throws {
            while cursor < end {
                try Task.checkCancellation()
                let start = cursor
                let (id, _) = try vint(&cursor, end: end, identifier: true)
                if parent == 0x1f43b675 && [0x1f43b675, 0x1c53bb6b, 0x1254c367, 0x114d9b74].contains(id) {
                    cursor = start; return
                }
                let (size, unknown) = try vint(&cursor, end: end)
                guard unknown || size <= UInt64(end - cursor) else { throw Failure.malformed }
                guard !unknown || id == 0x18538067 || id == 0x1f43b675 else { throw Failure.malformed }
                let limit = unknown ? end : cursor + Int(size)
                let payload = cursor..<limit
                switch id {
                case 0x18538067:
                    guard parent == 0 else { throw Failure.malformed }
                    segments += 1; guard segments == 1 else { throw Failure.unsupported }
                    try elements(&cursor, end: limit, parent: id)
                case 0x1654ae6b, 0x1f43b675:
                    guard parent == 0x18538067 else { throw Failure.malformed }
                    try elements(&cursor, end: limit, parent: id)
                case 0xae:
                    guard parent == 0x1654ae6b, track == nil else { throw Failure.unsupported }
                    try readTrack(payload); cursor = limit
                case 0xa0:
                    guard parent == 0x1f43b675 else { throw Failure.malformed }
                    try elements(&cursor, end: limit, parent: id)
                case 0xa3, 0xa1:
                    guard parent == (id == 0xa3 ? 0x1f43b675 : 0xa0) else { throw Failure.malformed }
                    try block(payload); cursor = limit
                case 0x75a2: // Signed nanoseconds of discard padding (negative=start trim unsupported).
                    guard parent == 0xa0, endTrim == 0, !payload.isEmpty, bytes[payload.lowerBound] & 0x80 == 0 else { throw Failure.unsupported }
                    let nanoseconds = try number(payload)
                    guard nanoseconds <= 120_000_000 else { throw Failure.unsupported }
                    endTrim = Int((nanoseconds * 48_000 + 500_000_000) / 1_000_000_000)
                    cursor = limit
                default: cursor = limit
                }
                if !unknown && cursor != limit { throw Failure.malformed }
            }
        }
        mutating func readTrack(_ range: Range<Int>) throws {
            var cursor = range.lowerBound
            var codec: [UInt8] = []; var kind: UInt64 = 0
            while cursor < range.upperBound {
                let (id, _) = try vint(&cursor, end: range.upperBound, identifier: true)
                let (size, unknown) = try vint(&cursor, end: range.upperBound)
                guard !unknown, size <= UInt64(range.upperBound - cursor) else { throw Failure.malformed }
                let part = cursor..<(cursor + Int(size))
                switch id {
                case 0xd7: track = try number(part)
                case 0x83: kind = try number(part)
                case 0x86: codec = Array(bytes[part])
                case 0x63a2: header = Array(bytes[part])
                default: break
                }
                cursor = part.upperBound
            }
            guard kind == 2, codec == Array("A_OPUS".utf8), let track, track > 0,
                  header.count == 19, header.starts(with: Array("OpusHead".utf8)), header[8] == 1,
                  (1...2).contains(header[9]), header[16] == 0, header[17] == 0, header[18] == 0
            else { throw Failure.unsupported }
        }
        mutating func block(_ range: Range<Int>) throws {
            guard endTrim == 0 else { throw Failure.unsupported } // Padding must be on the last block.
            var cursor = range.lowerBound
            let (blockTrack, unknown) = try vint(&cursor, end: range.upperBound)
            guard !unknown, let track, blockTrack == track, range.upperBound - cursor >= 3 else { throw Failure.malformed }
            let flags = bytes[cursor + 2]; cursor += 3
            // MediaRecorder writes unlaced blocks. Reject other lacing rather than misreading packets.
            guard flags & 0x06 == 0 else { throw Failure.unsupported }
            guard cursor < range.upperBound else { throw Failure.malformed }
            let toc = bytes[cursor], config = Int(toc >> 3)
            let samples: Int
            if config >= 16 { samples = 120 << (config & 3) }
            else if config >= 12 { samples = 480 << (config & 1) }
            else { samples = [480, 960, 1920, 2880][config & 3] }
            let count: Int
            switch toc & 3 {
            case 0: count = 1
            case 1, 2: count = 2
            default:
                guard range.upperBound - cursor >= 2 else { throw Failure.malformed }
                count = Int(bytes[cursor + 1] & 0x3f)
            }
            let duration = samples * count
            guard count > 0, duration <= 5760 else { throw Failure.malformed }
            guard frames == 0 || frames == duration else { throw Failure.unsupported }
            frames = duration; totalFrames += duration
            guard totalFrames <= 48_000 * 900, packets.count < 360_000 else { throw Failure.unsupported }
            packets.append(cursor..<range.upperBound)
        }
        func caf() throws -> Data {
            let preSkip = Int(header[10]) | (Int(header[11]) << 8)
            guard totalFrames > preSkip + endTrim else { throw Failure.malformed }
            var desc = Data(); desc.bigEndian(Double(48_000).bitPattern, count: 8)
            desc.append(contentsOf: "opus".utf8)
            for value in [0, 0, frames, Int(header[9]), 0] { desc.bigEndian(UInt64(value), count: 4) }
            // Core Audio's legacy Opus cookie: application, rate, frames/packet, bandwidth,
            // channels, FEC, final range. OpusHead itself is not a portable CAF cookie.
            let config = Int(bytes[packets[0].lowerBound] >> 3)
            let bandwidth = config < 12 ? 1101 + config / 4 : config < 16 ? 1104 + (config - 12) / 2 : [1101, 1103, 1104, 1105][(config - 16) / 4]
            var cookie = Data()
            for value in [2049, 48_000, frames, bandwidth, Int(header[9]), 1, 0] { cookie.bigEndian(UInt64(value), count: 4) }
            var table = Data()
            table.bigEndian(UInt64(packets.count), count: 8)
            table.bigEndian(UInt64(totalFrames - preSkip - endTrim), count: 8)
            table.bigEndian(UInt64(preSkip), count: 4); table.bigEndian(UInt64(endTrim), count: 4)
            var audio = Data(repeating: 0, count: 4)
            for packet in packets {
                try Task.checkCancellation()
                var length = packet.count; var encoded = [UInt8(length & 127)]; length >>= 7
                while length > 0 { encoded.insert(UInt8(length & 127) | 128, at: 0); length >>= 7 }
                table.append(contentsOf: encoded); audio.append(contentsOf: bytes[packet])
            }
            var output = Data([0x63, 0x61, 0x66, 0x66, 0, 1, 0, 0])
            for (id, payload) in [("desc", desc), ("kuki", cookie), ("pakt", table), ("data", audio)] {
                output.append(contentsOf: id.utf8); output.bigEndian(UInt64(payload.count), count: 8); output.append(payload)
            }
            return output
        }
    }
}

private extension Data {
    mutating func bigEndian(_ value: UInt64, count: Int) {
        for shift in stride(from: (count - 1) * 8, through: 0, by: -8) { append(UInt8(truncatingIfNeeded: value >> shift)) }
    }
}
