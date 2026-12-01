import Foundation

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
    /// After the router applied a `hello`; every handler sees it, in registration order.
    func helloReceived(_ message: BridgeMessage)
    /// A navigation started or the web content process ended: back to the state before hello.
    func pageStarted()
    func pageLoaded()
    func willResignActive()
    func didBecomeActive()
    /// The scene is gone: stop everything.
    func teardown()
}

extension BridgeHandler {
    func capabilityFields() -> [String: Any] { [:] }
    func helloReceived(_ message: BridgeMessage) {}
    func pageStarted() {}
    func pageLoaded() {}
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
    private(set) var handlers: [BridgeHandler] = []
    private var byOp: [String: BridgeHandler] = [:]

    init(state: BridgeState, emitter: BridgeEmitter) {
        self.state = state
        self.emitter = emitter
    }

    func register(_ handler: BridgeHandler) {
        handlers.append(handler)
        for op in handler.ops where byOp[op] == nil { byOp[op] = handler }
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
              state.handshake.accepts(version: version, op: op) else { return }
        if op == "hello" {
            state.handshake.hello(version: version, versions: request["versions"] as? [Int],
                                  features: request["features"] as? [String])
        }
        let message = BridgeMessage(op: op, version: version, body: request, ready: state.handshake.ready,
                                    wireVersion: state.handshake.wireVersion, inForeground: state.inForeground())
        if op == "hello" { handlers.forEach { $0.helloReceived(message) } }
        byOp[op]?.handle(message, reply: emitter)
    }

    func pageStarted() {
        state.handshake.reset()
        handlers.forEach { $0.pageStarted() }
    }
    func pageLoaded() { handlers.forEach { $0.pageLoaded() } }
    func willResignActive() { handlers.forEach { $0.willResignActive() } }
    func didBecomeActive() { handlers.forEach { $0.didBecomeActive() } }
    func teardown() { handlers.forEach { $0.teardown() } }
}
