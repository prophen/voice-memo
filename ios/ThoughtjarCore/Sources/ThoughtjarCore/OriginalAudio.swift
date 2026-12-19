import Foundation
import Observation

public struct OriginalAudio: Sendable {
    public let data: Data
    public let filename: String

    public init(id: UUID, data: Data, contentType: String?, expectedLength: Int64, status: Int) throws {
        guard status == 200, !data.isEmpty, data.count <= AudioImport.maxBytes,
              expectedLength == -1 || expectedLength == data.count else {
            throw URLError(.badServerResponse)
        }
        let type = contentType?.components(separatedBy: ";").first?.trimmingCharacters(in: .whitespaces).lowercased()
        guard let format = RecordingFormat.allCases.first(where: { $0.contentType == type }) else {
            throw URLError(.cannotDecodeContentData)
        }
        self.data = data
        filename = "Thoughtjar-\(id.uuidString.lowercased()).\(format.rawValue)"
    }
}

@MainActor @Observable public final class AudioExport {
    public private(set) var file: OriginalAudio?
    public private(set) var failed = false
    public var loading: Bool { task != nil }
    private var task: Task<Void, Never>?

    public init() {}

    @discardableResult
    public func start(session: UUID, currentSession: @escaping () -> UUID,
                      download: @escaping @MainActor () async throws -> OriginalAudio,
                      onFailure: @escaping (Error) -> Void) -> Task<Void, Never> {
        cancel()
        let request = Task {
            guard !Task.isCancelled else { return }
            defer { if !Task.isCancelled { task = nil } }
            guard session == currentSession() else { return }
            do {
                let original = try await download()
                guard !Task.isCancelled, session == currentSession() else { return }
                file = original
            } catch {
                guard !Task.isCancelled, session == currentSession(),
                      !(error is CancellationError), (error as? URLError)?.code != .cancelled else { return }
                failed = true
                onFailure(error)
            }
        }
        task = request
        return request
    }

    public func cancel() {
        task?.cancel()
        task = nil
        file = nil
        failed = false
    }
}
