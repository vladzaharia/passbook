/// Stub: registered with the router, claims no op and advertises no feature until its package fills it.
@MainActor
final class DiagnosticsHandler: BridgeHandler {
    let ops: Set<String> = []
    let features: [String] = []

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {}
}
