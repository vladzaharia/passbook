import Network
import UIKit

/// What the web view's load looks like to the person: the launch cover until the page is ready, the error
/// overlay with Reload when it is not, one automatic reload when connectivity returns, and the crash budget.
@MainActor
final class LoadStateController {
    private weak var host: UIView?
    private let reload: () -> Void
    private var errorView: UIView?
    private var cover: UIView?
    private var coverTimeout: Task<Void, Never>?
    private nonisolated(unsafe) var pathMonitor: NWPathMonitor?
    private var wasOnline: Bool?
    private var autoReloaded = false
    private var crashPolicy = CrashPolicy()

    /// `reload` loads the scanner again.
    init(reload: @escaping () -> Void) { self.reload = reload }

    deinit { pathMonitor?.cancel() }

    var hasCover: Bool { cover != nil }
    var isShowingError: Bool { errorView != nil }

    func installCover(in view: UIView) {
        host = view
        cover = LaunchCover.install(in: view)
        coverTimeout = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(LaunchCover.timeoutSeconds))
            guard !Task.isCancelled, self?.cover != nil else { return }
            Log.bridge.error("load.timeout")
            self?.showError()
        }
    }

    func removeCover() {
        guard let cover else { return }
        self.cover = nil
        coverTimeout?.cancel()
        coverTimeout = nil
        LaunchCover.remove(cover)
    }

    /// The page finished loading: no overlay, no reconnect watch.
    func pageFinished() {
        removeCover()
        errorView?.removeFromSuperview()
        errorView = nil
        pathMonitor?.cancel()
        pathMonitor = nil
    }

    func showError(message: String = "Could not load the scanner. Check your connection.") {
        removeCover()
        guard errorView == nil, let host else { return }
        autoReloaded = false
        errorView = LoadErrorOverlay.install(in: host, message: message) { [weak self] in
            self?.crashPolicy.reset()
            self?.reload()
        }
        retryWhenOnline()
    }

    /// The web content process ended: reload, or ask the operator when it keeps happening.
    func processTerminated() {
        switch crashPolicy.record(now: ProcessInfo.processInfo.systemUptime) {
        case .reload: reload()
        case .askOperator: showError(message: "The scanner stopped. Reload to continue.")
        }
    }

    /// Reloads once when connectivity comes back while the overlay is up; the Reload button stays.
    private func retryWhenOnline() {
        pathMonitor?.cancel()
        let monitor = NWPathMonitor()
        wasOnline = nil
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor in
                guard let self else { return }
                let shouldReload = ReloadOnReconnect.shouldReload(wasOnline: self.wasOnline, online: online,
                                                                  overlayShowing: self.errorView != nil, alreadyReloaded: self.autoReloaded)
                self.wasOnline = online
                guard shouldReload else { return }
                self.autoReloaded = true
                self.reload()
            }
        }
        monitor.start(queue: .main)
        pathMonitor = monitor
    }
}
