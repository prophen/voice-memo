import Foundation

@MainActor public func pollMemoDetail(
    ownerID: () -> String?,
    current: () -> Memo,
    wait: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
    refresh: () async -> Void
) async {
    guard !Task.isCancelled, let owner = ownerID() else { return }
    let id = current().id
    func shouldPoll() -> Bool {
        !Task.isCancelled && ownerID() == owner && current().id == id && current().isUnfinished
    }

    await refresh()
    while shouldPoll() {
        do { try await wait(.seconds(4)) } catch { return }
        guard shouldPoll() else { return }
        await refresh()
    }
}
