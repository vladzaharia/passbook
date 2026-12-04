import Foundation

/// What a secondary display's web page may be sent, and when. Pure; `SecondaryDisplayViewController` applies it.
struct SecondaryPageGate {
    struct Update: Equatable {
        let property: String
        let value: String
        let message: String
    }

    static let properties = ["status", "branding"]

    private(set) var loaded = false
    /// Latest legacy update per property, held until the page has loaded.
    private var pending: [String: Update] = [:]

    /// `displayPost` is dropped until the page's own load has finished (BRIDGE.md).
    var admitsPost: Bool { loaded }

    /// A navigation started: the page is not ready until it finishes.
    mutating func started() { loaded = false }

    /// The update to run now, or nil when it is held for `finished()` (or is not a known property).
    mutating func relay(_ update: Update) -> Update? {
        guard Self.properties.contains(update.property) else { return nil }
        guard loaded else {
            pending[update.property] = update
            return nil
        }
        return update
    }

    /// The page finished loading: the held updates, status first.
    mutating func finished() -> [Update] {
        loaded = true
        defer { pending = [:] }
        return Self.properties.compactMap { pending[$0] }
    }
}

/// How many times a crashed role page is reloaded before the region is given up.
struct ReloadBudget {
    let limit: Int
    let window: TimeInterval
    private var stamps: [Date] = []

    init(limit: Int = 3, window: TimeInterval = 60) {
        self.limit = limit
        self.window = window
    }

    /// True when a reload may run now; counts it.
    mutating func allow(at now: Date) -> Bool {
        stamps.removeAll { now.timeIntervalSince($0) >= window }
        guard stamps.count < limit else { return false }
        stamps.append(now)
        return true
    }
}

/// Where a secondary display's web view may go: the role page itself, `/scan` with `display-role` on the bridge
/// origin, and nothing else. Subframes, new windows and other paths are refused.
enum SecondaryPagePolicy {
    static func isRolePage(_ url: URL?, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Bool {
        guard let url, NavigationPolicy.isBridgeURL(url, debugOrigin: debugOrigin), url.path == "/scan" else { return false }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return items.contains { $0.name == "display-role" && ($0.value?.isEmpty == false) }
    }

    /// `isMainFrame` is false for subframes and for a new window (`window.open`, `target=_blank`: no target frame).
    static func allows(_ url: URL?, isMainFrame: Bool, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Bool {
        isMainFrame && isRolePage(url, debugOrigin: debugOrigin)
    }
}
