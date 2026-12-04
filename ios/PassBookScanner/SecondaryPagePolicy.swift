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
