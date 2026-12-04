import CoreGraphics
import Foundation

/// The secondary regions a page can give a role (display arrangements, design §9). `main` is the app's own window.
enum SecondaryRegion: String, CaseIterable {
    case outer, external
}

/// Roles a secondary region takes in v1: none accepts input.
enum SecondaryRole: String {
    case customer, off
}

/// One entry of the `displays` event.
struct DisplayRegionInfo: Equatable {
    let id: String
    let kind: String
    let width: Int
    let height: Int
    let available: Bool
    let reason: String?

    var payload: [String: Any] {
        var value: [String: Any] = ["id": id, "kind": kind, "width": width, "height": height, "available": available]
        if let reason { value["reason"] = reason }
        return value
    }
}

/// What the shell knows about the screens, in CSS px (points) after bar insets. Pure: tests build it by hand.
struct DisplaySnapshot {
    var deviceKind: String
    var main: CGSize
    /// nil: the device has no cover display.
    var cover: Cover?
    /// The external display, when one is connected.
    var external: CGSize?

    struct Cover {
        /// The size of the connected cover scene, or the profile's size while none is.
        var size: CGSize
        /// A cover scene is connected: the camera capture accessory is showing.
        var connected: Bool
        /// The OS offers the accessory at all.
        var offered: Bool
    }

    var regions: [DisplayRegionInfo] {
        var list = [Self.info("main", "inner", main, available: true, reason: nil)]
        if let cover {
            let reason = cover.connected ? nil : (cover.offered ? "needsCamera" : "notOffered")
            list.append(Self.info("outer", "cover", cover.size, available: cover.connected, reason: reason))
        }
        if let external { list.append(Self.info("external", "external", external, available: true, reason: nil)) }
        return list
    }

    /// Whether `assignDisplays` may name the region: listed, and not permanently unavailable.
    func accepts(_ region: SecondaryRegion) -> Bool {
        switch region {
        case .outer: cover?.offered == true
        case .external: external != nil
        }
    }

    private static func info(_ id: String, _ kind: String, _ size: CGSize, available: Bool, reason: String?) -> DisplayRegionInfo {
        DisplayRegionInfo(id: id, kind: kind, width: Int(max(0, size.width).rounded()), height: Int(max(0, size.height).rounded()),
                          available: available, reason: reason)
    }
}

/// The result of checking an `assignDisplays` request against the snapshot.
enum DisplayAssignment: Equatable {
    case accepted([SecondaryRegion: SecondaryRole])
    case refused(String)

    /// Checked in a fixed order, as on Android: shape (every key a secondary region, every value a string), then roles
    /// (anything outside `SecondaryRole`, such as scanner, operator, auto or unknown, is `UNSUPPORTED_ROLE`), then
    /// availability (`REGION_UNAVAILABLE` for a region the device does not list). All or nothing. A region the map
    /// leaves out is Off.
    static func resolve(_ assign: Any?, in snapshot: DisplaySnapshot) -> DisplayAssignment {
        guard let map = assign as? [String: Any] else { return .refused("UNSUPPORTED") }
        var names: [SecondaryRegion: String] = [:]
        for (key, value) in map {
            guard let region = SecondaryRegion(rawValue: key), let name = value as? String else { return .refused("UNSUPPORTED") }
            names[region] = name
        }
        var wanted: [SecondaryRegion: SecondaryRole] = [:]
        for (region, name) in names {
            guard let role = SecondaryRole(rawValue: name) else { return .refused("UNSUPPORTED_ROLE") }
            wanted[region] = role
        }
        for (region, role) in wanted where role != .off && !snapshot.accepts(region) { return .refused("REGION_UNAVAILABLE") }
        return .accepted(wanted)
    }
}

/// Phones with a cover display. The Duo's identifier and size come from the simulator profile (design §9.4); unverified on hardware.
enum DeviceProfile {
    static let coverModels: [String: CGSize] = ["iPhone19,4": CGSize(width: 466, height: 678)]

    static var machine: String {
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { String(cString: $0.bindMemory(to: CChar.self).baseAddress!) }
    }

    static func coverSize(machine: String) -> CGSize? { coverModels[machine] }
}
