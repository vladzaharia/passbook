import Foundation

/// The customer display bridge's wire level (src/shared/contracts/customer-display-bridge.ts and scan-customer.ts).
/// A role page says its level in `hello`; a message for an older page is downgraded as `downgradeCustomerView` does.
enum CustomerDisplayLevel {
    static let current = 2
    /// `DISPLAY_MESSAGE_MAX_BYTES`, in UTF-8 bytes.
    static let maxBytes = 16 * 1024
    /// The page's hello is a few keys; anything larger is not one.
    static let maxHelloBytes = 1024

    private static let statuses: Set<String> = ["ready", "checking", "accepted", "checkedOut", "rejected", "failed"]
    /// The keys `downgradeCustomerView` strips.
    private static let level2Keys = ["liveCode", "partial", "direction", "progress", "until", "glyph", "mark", "route", "lane"]
    private static let screens: Set<String> = ["ready", "review", "ok", "hold", "see_desk"]

    /// The level in a page's hello (`DisplayPageHelloSchema`): an integer 1 to 9, else absent. Unknown keys are ignored.
    static func level(fromHello json: String) -> Int? {
        guard json.utf8.count <= maxHelloBytes,
              let object = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { return nil }
        return integer(object["level"]).flatMap { (1...9).contains($0) ? $0 : nil }
    }

    /// What a page at `level` (nil: 1) gets for `raw`, or nil when the message is dropped: over `maxBytes`, not a JSON
    /// object, or a missing or unknown `status` or `revision`. At level 2 and above it is `raw` unchanged. Below, `view`
    /// is downgraded and `level` removed. Unknown keys stay; a `view` that is not an object or null is removed.
    static func message(_ raw: String, level: Int?) -> String? {
        guard raw.utf8.count <= maxBytes,
              var object = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let status = object["status"] as? String, statuses.contains(status),
              let revision = integer(object["revision"]), revision >= 0 else { return nil }
        if (level ?? 1) >= current { return raw }
        object["level"] = nil
        if let view = object["view"], !(view is NSNull) {
            if let view = view as? [String: Any] { object["view"] = downgrade(view) } else { object["view"] = nil }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// `downgradeCustomerView` for a client below level 2: `hold` reads as `see_desk` and every level-2 key goes.
    /// An unknown `screen` reads as `see_desk`, as `ScanCustomerViewReadSchema` reads it.
    static func downgrade(_ view: [String: Any]) -> [String: Any] {
        var view = view
        for key in level2Keys { view[key] = nil }
        if let screen = view["screen"] as? String, screens.contains(screen), screen != "hold" { return view }
        view["screen"] = "see_desk"
        return view
    }

    /// A JSON integer: not a Bool, and no fraction (`2.0` is 2, as in JavaScript).
    private static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double == double.rounded(), abs(double) < 1e15 else { return nil }
        return Int(double)
    }
}
