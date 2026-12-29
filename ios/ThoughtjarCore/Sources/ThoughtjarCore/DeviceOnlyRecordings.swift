import Foundation

/// Deliberately not an account RecordingStore. No transport, upload queue, or
/// account identifier is involved. Keep files even if the user later ages out
/// of the restricted experience; they are never automatically migrated/synced.
@MainActor public final class DeviceOnlyRecordings {
    public static let owner = "device-only"
    public static let origin = "local-only"
    public let store: RecordingStore
    public init(root: URL) throws {
        var root = root
        store = try RecordingStore(root: root)
        #if os(iOS)
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        try root.setResourceValues(values)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: root.path)
        #endif
    }
    public func recordings() throws -> [LocalRecording] {
        try store.recordings(ownerID: Self.owner, server: Self.origin)
    }
    public func playbackURL(_ item: LocalRecording) -> URL? {
        guard let file = store.playbackURL(for: item, ownerID: Self.owner, server: Self.origin),
              FileManager.default.isReadableFile(atPath: file.path) else { return nil }
        return file
    }
    public func delete(_ item: LocalRecording) throws {
        guard item.ownerID == Self.owner, item.server == Self.origin,
              try recordings().contains(where: { $0.id == item.id }) else {
            throw APIError(status: 403, message: "This recording is not in the private library.")
        }
        try store.remove(item)
    }
}
