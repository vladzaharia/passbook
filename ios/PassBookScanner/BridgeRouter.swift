import Foundation
import UIKit
import WebKit

/// How handlers send an event to the page. Tests capture output with a fake; the app uses `WebViewEmitter`.
@MainActor
protocol BridgeEmitter: AnyObject {
    /// `version` is added by the emitter; fields are the event body.
    func emit(_ fields: [String: Any])
}

/// Handshake state shared by the router and the handlers that need to know whether the page said hello.
@MainActor
final class BridgeState {
    var handshake = BridgeHandshake()
    var inForeground: () -> Bool = { true }
}

/// One decoded message from the page, already past the handshake's version check.
struct BridgeMessage {
    let op: String
    let version: Int
    let body: [String: Any]
    let ready: Bool
    let wireVersion: Int
    let inForeground: Bool
}

/// A feature of the bridge. Claims ops, advertises features, and reacts to page and app lifecycle.
/// Every hook has a no-op default so a handler implements only what it needs.
@MainActor
protocol BridgeHandler: AnyObject {
    /// Ops this handler answers. An op is claimed by at most one handler.
    var ops: Set<String> { get }
    /// Names added to `features` in `ready` and `capabilities`, in order.
    var features: [String] { get }
    /// Extra top-level capability keys, merged into the snapshot.
    func capabilityFields() -> [String: Any]
    func handle(_ message: BridgeMessage, reply: BridgeEmitter)
    /// Handed over at registration: the view controller, web view and emitter.
    func attach(_ context: BridgeContext)
    /// After the router applied a `hello`; every handler sees it, in registration order.
    func helloReceived(_ message: BridgeMessage)
    /// After every handler has seen the hello. The capabilities snapshot goes out here, so registration
    /// order never decides whether a handler's hello state is in `ready`.
    func postHello(_ message: BridgeMessage)
    /// A navigation started: back to the state before hello.
    func pageStarted()
    func pageLoaded()
    /// A load failed (not a cancelled or policy-interrupted one). Nothing resets by default.
    func pageFailed(_ error: Error)
    /// The web content process ended. By default the same reset as a new navigation.
    func webContentTerminated()
    /// A verdict for a main-frame navigation, consulted before `NavigationPolicy`; nil means not mine.
    func decidePolicy(for action: WKNavigationAction) -> BridgeNavigationDecision?
    func sceneConnected(_ scene: UIScene)
    func sceneDisconnected(_ scene: UIScene)
    func willResignActive()
    func didBecomeActive()
    /// The scene is gone: stop everything.
    func teardown()
}

extension BridgeHandler {
    func capabilityFields() -> [String: Any] { [:] }
    func attach(_ context: BridgeContext) {}
    func helloReceived(_ message: BridgeMessage) {}
    func postHello(_ message: BridgeMessage) {}
    func pageStarted() {}
    func pageLoaded() {}
    func pageFailed(_ error: Error) {}
    func webContentTerminated() { pageStarted() }
    func decidePolicy(for action: WKNavigationAction) -> BridgeNavigationDecision? { nil }
    func sceneConnected(_ scene: UIScene) {}
    func sceneDisconnected(_ scene: UIScene) {}
    func willResignActive() {}
    func didBecomeActive() {}
    func teardown() {}
}

/// Decodes what the page posts and hands it to the handler that claims the op. An op nobody claims is
/// dropped without a reply, as it always was.
@MainActor
final class BridgeRouter {
    let state: BridgeState
    let emitter: BridgeEmitter
    let context: BridgeContext
    /// Whether the current page may use this op. The app sets it from the web view's URL; tests leave it open.
    var trustsPage: (String) -> Bool = { _ in true }
    /// The device-mode profile in force. Every op passes through it before any handler or the handshake sees it.
    var profile: () -> DeviceModeProfile = { .unmanaged }
    private(set) var handlers: [BridgeHandler] = []
    private var byOp: [String: BridgeHandler] = [:]

    init(state: BridgeState, emitter: BridgeEmitter, context: BridgeContext? = nil) {
        self.state = state
        self.emitter = emitter
        self.context = context ?? BridgeContext(emitter: emitter)
    }

    func register(_ handler: BridgeHandler) {
        handlers.append(handler)
        for op in handler.ops {
            assert(byOp[op] == nil, "op \(op) is claimed by two handlers")
            if byOp[op] == nil { byOp[op] = handler }
        }
        handler.attach(context)
    }

    var features: [String] { handlers.flatMap(\.features) }

    func capabilityFields() -> [String: Any] {
        handlers.reduce(into: [:]) { $0.merge($1.capabilityFields()) { _, new in new } }
    }

    /// The page's JSON text. Size and origin checks happen before this, where the message arrives.
    func receive(raw: String) {
        guard let data = raw.data(using: .utf8),
              let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        dispatch(request)
    }

    func dispatch(_ request: [String: Any]) {
        guard let version = request["version"] as? Int, version == 1 || version == 2,
              let op = request["op"] as? String,
              trustsPage(op) else { return }
        // Default deny, ahead of every handler: a locked profile answers anything off its allow-list with
        // `NOT_PERMITTED`, including an op no handler claims and one a later version adds.
        guard profile().allows(op: op, body: request) else { refuse(request); return }
        guard state.handshake.accepts(version: version, op: op) else { return }
        #if DEBUG
        Log.bridge.debug("rx op=\(op, privacy: .public)")
        #endif
        if op == "hello" {
            state.handshake.hello(version: version, versions: request["versions"] as? [Int],
                                  features: request["features"] as? [String])
        }
        let message = BridgeMessage(op: op, version: version, body: request, ready: state.handshake.ready,
                                    wireVersion: state.handshake.wireVersion, inForeground: state.inForeground())
        if op == "hello" {
            handlers.forEach { $0.helloReceived(message) }
            handlers.forEach { $0.postHello(message) }
        }
        byOp[op]?.handle(message, reply: emitter)
    }

    /// `shellResult {ok:false, code:'NOT_PERMITTED'}`, correlated on the request's `id`. An op with no `id`
    /// cannot be correlated and is dropped.
    private func refuse(_ request: [String: Any]) {
        Log.bridge.info("op.refused")
        guard let id = request["id"] as? String, (1...100).contains(id.count) else { return }
        emitter.emit(["event": "shellResult", "id": id, "ok": false, "code": "NOT_PERMITTED"])
    }

    func pageStarted() {
        state.handshake.reset()
        handlers.forEach { $0.pageStarted() }
    }
    func pageLoaded() { handlers.forEach { $0.pageLoaded() } }
    func pageFailed(_ error: Error) { handlers.forEach { $0.pageFailed(error) } }
    func webContentTerminated() {
        state.handshake.reset()
        handlers.forEach { $0.webContentTerminated() }
    }
    func decideNavigation(_ action: WKNavigationAction) -> BridgeNavigationDecision? {
        for handler in handlers { if let decision = handler.decidePolicy(for: action) { return decision } }
        return nil
    }
    func sceneConnected(_ scene: UIScene) { handlers.forEach { $0.sceneConnected(scene) } }
    func sceneDisconnected(_ scene: UIScene) { handlers.forEach { $0.sceneDisconnected(scene) } }
    func willResignActive() { handlers.forEach { $0.willResignActive() } }
    func didBecomeActive() { handlers.forEach { $0.didBecomeActive() } }
    func teardown() { handlers.forEach { $0.teardown() } }
}
