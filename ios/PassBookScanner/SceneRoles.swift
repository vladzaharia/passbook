import UIKit

/// Display arrangements on iOS (design §9): the `displays` event, `assignDisplays` and `displayPost`.
/// The main region is never touched here; secondary regions only ever show a read-only role page.
@MainActor
final class SceneRoles: BridgeHandler {
    /// UTF-8 bytes of the serialized message, with `/` unescaped like `JSON.stringify`, which is how the page counts.
    static let postLimit = CustomerDisplayLevel.maxBytes
    /// An inbound bridge message carrying a full post: the post plus the envelope (`v`, `op`, `id`, `region`).
    static let inboundLimit = postLimit + 1024

    let ops: Set<String> = ["assignDisplays", "displayPost"]
    let features: [String] = ["displays"]

    private let source: DisplaySource
    private let state: BridgeState
    private let emitter: BridgeEmitter
    /// The main region's size in CSS px after bar insets.
    var mainSize: () -> CGSize
    /// Where role pages load from.
    var origin: () -> URL = {
        if let origin = DebugStartURL.origin {
            var parts = URLComponents()
            parts.scheme = origin.scheme
            parts.host = origin.host
            parts.port = origin.port
            if let url = parts.url { return url }
        }
        return URL(string: "https://\(NavigationPolicy.trustedHost)")!
    }

    private var wanted: [SecondaryRegion: SecondaryRole] = [:]
    private var shown: [SecondaryRegion: DisplaySurface] = [:]
    private var lastSent: Data?
    /// The latest `hello` listed `displays`: only then does the page get the event.
    private var pageListedDisplays = false

    /// The legacy customer-screen model; role pages get its status and branding.
    private let legacy: CustomerDisplayModel?

    init(source: DisplaySource, state: BridgeState, emitter: BridgeEmitter, legacy: CustomerDisplayModel? = nil,
         mainSize: @escaping () -> CGSize = { .zero }) {
        self.legacy = legacy
        self.source = source
        self.state = state
        self.emitter = emitter
        self.mainSize = mainSize
        source.observe { [weak self] in self?.refresh() }
        legacy?.observe { [weak self] change in self?.legacyChanged(change) }
    }

    private func legacyChanged(_ change: CustomerDisplayModel.Change) {
        guard change != .sound else { return }
        for surface in shown.values { relayLegacy(change, to: surface) }
    }

    private func relayLegacy(_ change: CustomerDisplayModel.Change, to surface: DisplaySurface) {
        guard let legacy else { return }
        switch change {
        case .status:
            guard let value = Self.json(legacy.status.rawValue),
                  let message = Self.json(["op": "customerStatus", "status": legacy.status.rawValue]) else { return }
            surface.relay(property: "status", value: value, message: message)
        case .branding:
            var op: [String: Any] = ["op": "customerBranding", "branding": legacy.branding.payload, "sound": legacy.sound]
            if let timeZone = legacy.timeZone { op["timeZone"] = timeZone }
            guard let value = Self.json(legacy.branding.payload), let message = Self.json(op) else { return }
            surface.relay(property: "branding", value: value, message: message)
        case .sound: break
        }
    }

    private static func json(_ value: Any) -> String? {
        guard JSONSerialization.isValidJSONObject([value]),
              let data = try? JSONSerialization.data(withJSONObject: [value], options: [.sortedKeys, .withoutEscapingSlashes]),
              let text = String(data: data, encoding: .utf8) else { return nil }
        return String(text.dropFirst().dropLast())
    }

    func attach(_ context: BridgeContext) {
        guard mainSize().equalTo(.zero) else { return }
        mainSize = { [weak context] in
            guard let view = context?.viewController?.view else { return .zero }
            let insets = view.safeAreaInsets
            return CGSize(width: view.bounds.width - insets.left - insets.right,
                          height: view.bounds.height - insets.top - insets.bottom)
        }
    }

    var snapshot: DisplaySnapshot {
        let cover = source.coverSize.map { size in
            let surface = source.surfaces[.outer]
            return DisplaySnapshot.Cover(size: surface?.size ?? size, connected: surface != nil, offered: source.coverOffered)
        }
        return DisplaySnapshot(deviceKind: source.deviceKind, main: mainSize(), cover: cover,
                               external: source.surfaces[.external]?.size)
    }

    func helloReceived(_ message: BridgeMessage) {
        pageListedDisplays = (message.body["features"] as? [String])?.contains("displays") == true
    }

    func postHello(_ message: BridgeMessage) {
        lastSent = nil
        refresh()
    }

    /// A new page session or a reload: every role page closes and every wish is forgotten, as on Android. The page
    /// assigns again after the next `displays`, which `hello` sends.
    func pageStarted() {
        closeAll()
        lastSent = nil
    }

    /// Applies the wanted roles to the surfaces that exist, then tells the page what the regions are now.
    func refresh() {
        reconcile()
        guard state.handshake.ready, pageListedDisplays else { return }
        let snapshot = snapshot
        let event: [String: Any] = ["event": "displays", "deviceKind": snapshot.deviceKind,
                                    "regions": snapshot.regions.map(\.payload)]
        guard let data = try? JSONSerialization.data(withJSONObject: event, options: [.sortedKeys]), data != lastSent else { return }
        lastSent = data
        emitter.emit(event)
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard message.ready, pageListedDisplays else { return }
        if message.op == "assignDisplays" { assign(message, reply: reply) } else { post(message) }
    }

    private func assign(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard let id = message.body["id"] as? String, (1...100).contains(id.count) else { return }
        switch DisplayAssignment.resolve(message.body["assign"], in: snapshot) {
        case .refused(let code):
            reply.result(id: id, fields: ["event": "displaysResult", "ok": false, "code": code])
        case .accepted(let roles):
            wanted = roles.filter { $0.value != .off }
            refresh()
            reply.result(id: id, fields: ["event": "displaysResult", "ok": true])
        }
    }

    /// Relayed to the named region only, and only while a role page is showing there. A dropped post has no reply.
    private func post(_ message: BridgeMessage) {
        guard let name = message.body["region"] as? String, let region = SecondaryRegion(rawValue: name),
              let payload = message.body["message"], !(payload is NSNull),
              JSONSerialization.isValidJSONObject([payload]),
              let data = try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed, .withoutEscapingSlashes]),
              data.count <= Self.postLimit, let json = String(data: data, encoding: .utf8),
              let surface = shown[region] else { return }
        surface.post(json)
    }

    private func reconcile() {
        for region in SecondaryRegion.allCases {
            let surface = source.surfaces[region]
            if region == .external, surface == nil { wanted[region] = nil }
            if let current = shown[region], current !== surface || wanted[region] == nil {
                if current === surface { current.clear() }
                shown[region] = nil
            }
            if let surface, wanted[region] == .customer, shown[region] == nil, let url = roleURL("customer", region) {
                surface.onFailed = { [weak self] in self?.surfaceFailed(region) }
                surface.show(url: url)
                shown[region] = surface
                relayLegacy(.status, to: surface)
                relayLegacy(.branding, to: surface)
            }
        }
    }

    /// The role page crashed too often: the region is Off until the page assigns it again.
    private func surfaceFailed(_ region: SecondaryRegion) {
        wanted[region] = nil
        if let surface = shown[region], source.surfaces[region] === surface { surface.clear() }
        shown[region] = nil
        refresh()
    }

    private func roleURL(_ role: String, _ region: SecondaryRegion) -> URL? {
        var parts = URLComponents(url: origin(), resolvingAgainstBaseURL: false)
        parts?.path = "/scan"
        parts?.queryItems = [URLQueryItem(name: "display-role", value: role), URLQueryItem(name: "region", value: region.rawValue)]
        return parts?.url
    }

    func teardown() { closeAll() }

    private func closeAll() {
        for (region, surface) in shown where source.surfaces[region] === surface { surface.clear() }
        shown = [:]
        wanted = [:]
    }
}
