import Foundation

/// The `ready` and `capabilities` events: hardware snapshot, layout, handler contributions and `features`.
/// Register it last so a `hello` has been applied by every other handler before the snapshot is built.
@MainActor
final class CapabilitiesHandler: BridgeHandler {
    let ops: Set<String> = []
    let features: [String] = []

    weak var router: BridgeRouter?
    private let hardware: ScannerHardware
    private let state: BridgeState
    private let emitter: BridgeEmitter
    /// Set by the view that owns the web view: posture geometry, and whether the page is on the trusted origin.
    var layout: () -> [String: Any] = { [:] }
    var pageIsTrusted: () -> Bool = { false }
    /// `/scan` only: a trusted page elsewhere (admin) gets `ready` with the feature names and nothing else.
    var pageIsScanner: () -> Bool = { false }
    /// A holder page gets feature changes only, never the scanner hardware snapshot.
    var holderCanReceiveChanges: () -> Bool = { false }

    init(hardware: ScannerHardware, state: BridgeState, emitter: BridgeEmitter) {
        self.hardware = hardware
        self.state = state
        self.emitter = emitter
        hardware.onChange = { [weak self] in self?.refresh() }
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {}

    func postHello(_ message: BridgeMessage) { refresh() }
    func pageLoaded() { refresh() }

    func refresh() {
        guard pageIsTrusted() else { return }
        guard pageIsScanner() else { refreshFeaturesOnly(); return }
        var capabilities = hardware.capabilities
        capabilities["layout"] = layout()
        capabilities.merge(router?.capabilityFields() ?? [:]) { _, new in new }
        let features = router?.features ?? []
        let snapshot: [String: Any] = ["capabilities": capabilities, "features": features]
        guard let data = try? JSONSerialization.data(withJSONObject: snapshot, options: [.sortedKeys]),
              let kind = state.handshake.outgoing(snapshot: data) else { return }
        var message: [String: Any] = [
            "event": kind == .ready ? "ready" : "capabilities",
            "capabilities": capabilities,
            "features": features,
        ]
        if kind == .ready {
            let nfc = capabilities["nfc"] as? [String: Any]
            message["nfc"] = nfc?["available"] as? Bool ?? false
            message["ecp"] = false
            message["diagnostics"] = false
            message["appVersion"] = capabilities["appVersion"] as? String ?? "1"
        }
        emitter.emit(message)
    }

    private func refreshFeaturesOnly() {
        let features = router?.features ?? []
        guard let data = try? JSONSerialization.data(withJSONObject: features),
              let kind = state.handshake.outgoing(snapshot: data) else { return }
        if kind == .ready { emitter.emit(["event": "ready", "features": features]) }
        else if holderCanReceiveChanges() { emitter.emit(["event": "capabilities", "features": features, "capabilities": [:]]) }
    }
}
