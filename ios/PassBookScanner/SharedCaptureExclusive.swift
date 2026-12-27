import Foundation

/// A native process-wide lease: no window may start an ordinary read while a private reader owns the antenna.
@MainActor
enum SharedCaptureExclusive {
    private static var owner: UUID?
    static var isHeld: Bool { owner != nil }
    static func acquire(_ id: UUID) -> Bool {
        guard owner == nil else { return false }
        owner = id
        return true
    }
    static func release(_ id: UUID) {
        if owner == id { owner = nil }
    }
}
