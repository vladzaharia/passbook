import UIKit
import WebKit

/// What a navigation hook may answer; the same verdicts `NavigationPolicy` gives.
typealias BridgeNavigationDecision = NavigationPolicy.Decision

/// Handed to each handler at registration. References are weak: the view controller owns the router.
@MainActor
final class BridgeContext {
    weak var viewController: UIViewController?
    weak var webView: WKWebView?
    let emitter: BridgeEmitter

    init(emitter: BridgeEmitter) { self.emitter = emitter }

    /// Presentation anchor for sheets and system UI a handler needs to show.
    var window: UIWindow? { viewController?.view.window }
}

extension BridgeEmitter {
    /// Replies to a request: the fields plus the request's `id`, which new ops correlate on.
    func result(id: String, fields: [String: Any]) {
        var event = fields
        event["id"] = id
        emit(event)
    }
}

/// Tasks a handler started, cancelled together in `teardown`.
@MainActor
final class TaskBag {
    private var tasks: [Task<Void, Never>] = []

    func add(_ task: Task<Void, Never>) { tasks.append(task) }

    func cancelAll() {
        tasks.forEach { $0.cancel() }
        tasks = []
    }
}
