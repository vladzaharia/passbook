import Foundation

/// Waits for `about:blank` to commit, or for its own grace timeout. Each wait owns its timer: a timer left
/// over from an earlier wait never ends a later one.
@MainActor
final class BlankWaiter {
    private var counter = 0
    private var pending: (id: Int, continuation: CheckedContinuation<Void, Never>)?
    private let sleep: @Sendable (UInt64) async -> Void

    init(sleep: @escaping @Sendable (UInt64) async -> Void = { try? await Task.sleep(nanoseconds: $0) }) {
        self.sleep = sleep
    }

    var isWaiting: Bool { pending != nil }

    func wait(grace: UInt64, start: () -> Void) async {
        finish()  // an earlier wait ends here, so its continuation is never left hanging
        counter += 1
        let id = counter
        let sleep = sleep
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            pending = (id, continuation)
            start()
            Task { @MainActor [weak self] in
                await sleep(grace)
                self?.finish(id: id)
            }
        }
    }

    /// The commit ends the current wait; a timer passes its own id and ends only that wait.
    func finish(id: Int? = nil) {
        guard let current = pending, id == nil || id == current.id else { return }
        pending = nil
        current.continuation.resume()
    }
}
