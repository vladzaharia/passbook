import JavaScriptCore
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
              let object = parseObject(json) else { return nil }
        return integer(object["level"]).flatMap { (1...9).contains($0) ? $0 : nil }
    }

    /// Deepest value allowed, counted as `StrictJson` on Android does: the root is depth 0, a value deeper than this drops the message.
    static let maxDepth = 64

    /// The JavaScript normalizer, compiled once. A lone surrogate escape becomes U+FFFD (`JSONSerialization` rejects it, and Swift strings cannot hold one). JavaScriptCore is not thread safe, so every call holds `jsParserLock`.
    nonisolated(unsafe) private static let jsNormalizer: JSValue? = JSContext()?.evaluateScript(
        """
        (s) => { try { const v = JSON.parse(s); if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
          return JSON.stringify(v).replace(/\\\\\\\\|\\\\u(d[89a-f][0-9a-f]{2})/g, (m, hex) => (hex ? '\\\\ufffd' : m)); } catch (e) { return null; } }
        """)
    private static let jsParserLock = NSLock()

    /// A JSON object as `JSON.parse` reads it: the last of a repeated key wins, which `JSONSerialization` does not do.
    /// The text goes through `JSON.parse` and `JSON.stringify` in JavaScriptCore, then the usual parser. Nested deeper than `maxDepth`, it is nil.
    static func parseObject(_ json: String) -> [String: Any]? {
        guard withinDepth(json) else { return nil }
        jsParserLock.lock()
        defer { jsParserLock.unlock() }
        guard let normalize = jsNormalizer,
              let text = normalize.call(withArguments: [json]), text.isString else { return nil }
        return (try? JSONSerialization.jsonObject(with: Data(text.toString().utf8))) as? [String: Any]
    }

    /// True when no value of the JSON text is deeper than `maxDepth` (the root is 0). Strings are skipped; syntax is left to `JSON.parse`.
    static func withinDepth(_ json: String) -> Bool {
        var depth = 0
        var inString = false
        var escaped = false
        for byte in json.utf8 {
            if inString {
                if escaped { escaped = false } else if byte == 0x5C { escaped = true } else if byte == 0x22 { inString = false }
                continue
            }
            switch byte {
            case 0x20, 0x09, 0x0A, 0x0D, 0x2C, 0x3A: continue // space, tab, newline, return, comma, colon
            case 0x5D, 0x7D: depth -= 1 // ] }
            default:
                if depth > maxDepth { return false } // a value starts here
                if byte == 0x5B || byte == 0x7B { depth += 1 } else if byte == 0x22 { inString = true }
            }
        }
        return true
    }

    /// What a page at `level` (nil: 1) gets for `raw`, or nil when the message is dropped (`downgradeDisplayMessage`):
    /// over `maxBytes`, not a JSON object, or an invalid `status`, `revision`, `branding`, `sound` or `display` (present and not an object). At level 2 and
    /// above it is `raw` unchanged. Below, `level` is removed and `view` is downgraded; a `view` that is not null or a
    /// valid view (`ScanCustomerViewSchema`) is removed. Other keys stay.
    static func message(_ raw: String, level: Int?) -> String? {
        guard raw.utf8.count <= maxBytes,
              var object = parseObject(raw),
              let status = object["status"] as? String, statuses.contains(status),
              let revision = integer(object["revision"]), revision >= 0,
              validBranding(object["branding"]),
              object["display"] == nil || object["display"] is [String: Any], // CustomerDisplaySettingsReadSchema: every field is caught, only a non-object fails
              object["sound"] == nil || bool(object["sound"]) != nil else { return nil }
        if (level ?? 1) >= current { return raw }
        object["level"] = nil
        if let view = object["view"], !(view is NSNull) {
            if let view = view as? [String: Any], validView(view) { object["view"] = downgrade(view) } else { object["view"] = nil }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// `downgradeCustomerView` for a client below level 2: `hold` reads as `see_desk` and every level-2 key goes.
    static func downgrade(_ view: [String: Any]) -> [String: Any] {
        var view = view
        for key in level2Keys { view[key] = nil }
        if view["screen"] as? String == "hold" { view["screen"] = "see_desk" }
        return view
    }

    private static let goGlyphs: Set<String> = ["check", "check-circle", "arrow", "door-open", "walk", "ticket", "wave", "star", "sparkles", "gift", "none"]
    private static let deskGlyphs: Set<String> = ["bell", "staff", "desk", "chat", "info", "hand-raised", "dots"]
    private static let routes: Set<String> = ["ahead", "left", "right", "ahead-left", "ahead-right", "up", "down", "back"]
    private static let baseKeys: Set<String> = ["v", "ref", "at", "where", "band", "greet", "chips", "panel", "lines", "milestone", "test", "figure", "welcome", "screen"]

    /// `ScanCustomerViewSchema`: strict keys, scalar limits and the screen matrix. Text lengths count UTF-16 units, as zod does.
    /// Chips, the panel with its rows and lines are checked to the strict schema, icons included (`icons`).
    static func validView(_ view: [String: Any]) -> Bool {
        guard Set(view.keys).isSubset(of: baseKeys.union(level2Keys)),
              integer(view["v"]) == 1, text(view["ref"], 1...64) != nil, let at = integer(view["at"]), at >= 0,
              text(view["where"], 0...40) != nil, let screen = view["screen"] as? String, screens.contains(screen),
              validBand(view["band"]), nullableText(view["greet"], 24), validChips(view["chips"]), validPanel(view["panel"]),
              validLines(view["lines"]), view["milestone"] is NSNull || ["count", "all_in", "reward"].contains(view["milestone"] as? String ?? ""),
              bool(view["test"]) != nil,
              view["figure"] == nil || text(view["figure"], 0...24) != nil,
              view["welcome"] == nil || text(view["welcome"], 0...40) != nil else { return false }
        let desk = screen == "hold" || screen == "see_desk"
        if view["liveCode"] != nil, bool(view["liveCode"]) != true { return false }
        if view["partial"] != nil, bool(view["partial"]) != true { return false }
        if let direction = view["direction"], !["in", "out"].contains(direction as? String ?? "") { return false }
        if let until = view["until"], text(until, 0...24) == nil { return false }
        if let mark = view["mark"], !((mark as? String)?.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil) { return false }
        if let route = view["route"], !routes.contains(route as? String ?? "") { return false }
        if let lane = view["lane"], !validLane(lane) { return false }
        if let progress = view["progress"] {
            guard let progress = progress as? [String: Any], Set(progress.keys) == ["n", "goal"],
                  let n = integer(progress["n"]), let goal = integer(progress["goal"]),
                  (0...20).contains(n), (1...20).contains(goal), n <= goal, screen == "ok" || screen == "review" else { return false }
        }
        if view["partial"] != nil, screen != "ok" { return false }
        if desk, ["liveCode", "partial", "progress", "until"].contains(where: { view[$0] != nil }) { return false }
        if let glyph = view["glyph"] {
            guard let glyph = glyph as? String, goGlyphs.contains(glyph) || deskGlyphs.contains(glyph) else { return false }
            let deskGlyph = deskGlyphs.contains(glyph)
            if (screen == "ok" && deskGlyph) || (desk && !deskGlyph) { return false }
        }
        return true
    }

    private static func validBand(_ value: Any?) -> Bool {
        guard let band = value as? [String: Any], Set(band.keys).isSubset(of: ["headline", "sub"]) else { return false }
        return text(band["headline"], 0...40) != nil && nullableText(band["sub"], 40)
    }

    /// `SCAN_ICONS` (src/passkit/template/scan-display/icons.ts); the vectors carry the list and a test compares it.
    static let icons: Set<String> = [
        "user", "users", "child", "accessible", "id-card", "crown", "star", "gem",
        "award", "medal", "trophy", "sparkles", "ticket", "door-open", "armchair", "map-pin",
        "mic", "music", "parking", "key", "cloakroom", "coffee", "utensils", "wine",
        "cake", "vegetarian", "gluten-free", "gift", "stamp", "coins", "wallet", "card",
        "percent", "tag", "dumbbell", "pool", "health", "info", "hand", "calendar",
        "infinity", "clock", "plane"
    ]
    private static let tones: Set<String> = ["neutral", "teal", "violet", "gold"]
    private static let kinds: Set<String> = ["membership", "loyalty", "balance", "ticket", "offer", "access", "details", "note", "custom"]

    private static func icon(_ value: Any?, nullable: Bool = true) -> Bool {
        if value is NSNull { return nullable }
        return (value as? String).map(icons.contains) ?? false
    }

    private static func number(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return false }
        return number.doubleValue.isFinite
    }

    private static func tone(_ value: Any?, _ allowed: Set<String>) -> Bool {
        (value as? String).map(allowed.contains) ?? false
    }

    private static func validChips(_ value: Any?) -> Bool {
        guard let chips = value as? [Any] else { return false }
        return chips.count <= 2 && chips.allSatisfy(validChip)
    }

    /// `ScanChipSchema`.
    private static func validChip(_ value: Any) -> Bool {
        guard let chip = value as? [String: Any] else { return false }
        return chip["id"] is String && text(chip["text"], 1...16) != nil && tone(chip["tone"], tones) && icon(chip["icon"])
    }

    /// `ScanDisplayPanelSchema`, or null.
    private static func validPanel(_ value: Any?) -> Bool {
        if value is NSNull { return true }
        guard let panel = value as? [String: Any], panel["id"] is String, tone(panel["kind"], kinds),
              nullableText(panel["title"], 24), icon(panel["icon"]), panel["tone"] is NSNull || tone(panel["tone"], tones),
              let rows = panel["rows"] as? [Any], (1...6).contains(rows.count) else { return false }
        return rows.allSatisfy { ($0 as? [String: Any]).map(validRow) ?? false }
    }

    /// `ScanDisplayRowSchema`, by `type`. Text limits count UTF-16 units, as zod does.
    private static func validRow(_ row: [String: Any]) -> Bool {
        guard row["id"] is String, let type = row["type"] as? String else { return false }
        func items(_ range: ClosedRange<Int>, _ check: ([String: Any]) -> Bool) -> Bool {
            guard let list = row["items"] as? [Any], range.contains(list.count) else { return false }
            return list.allSatisfy { ($0 as? [String: Any]).map(check) ?? false }
        }
        switch type {
        case "heading": return text(row["text"], 0...24) != nil && nullableText(row["detail"], 24)
        case "field": return text(row["label"], 0...20) != nil && text(row["value"], 0...48) != nil && icon(row["icon"]) && bool(row["strong"]) != nil
        case "big":
            return nullableText(row["label"], 20) && text(row["value"], 0...12) != nil && nullableText(row["unit"], 12)
                && (row["tone"] is NSNull || tone(row["tone"], tones))
        case "columns":
            guard tone(row["size"], ["big", "normal"]), bool(row["oneLine"]) != nil else { return false }
            let big = row["size"] as? String == "big"
            return items(2...4) { text($0["label"], 0...12) != nil && text($0["value"], 0...16) != nil && (!big || ($0["value"] as? String ?? "").unicodeScalars.count <= 8) }
        case "progress":
            guard number(row["value"]), let goal = integer(row["goal"]), (1...1000).contains(goal), row["before"] is NSNull || number(row["before"]),
                  tone(row["style"], ["stamps", "bar"]), icon(row["icon"]), let rewards = integer(row["rewards"]), rewards >= 0 else { return false }
            return text(row["caption"], 0...48) != nil
        case "money":
            guard nullableText(row["label"], 20), number(row["amount"]), text(row["text"], 0...16) != nil, bool(row["low"]) != nil,
                  row["before"] is NSNull || number(row["before"]), row["change"] is NSNull || number(row["change"]),
                  row["currency"] is NSNull || (row["currency"] as? String)?.range(of: "^[A-Z]{3}$", options: .regularExpression) != nil,
                  let pending = row["pending"] as? [Any], pending.count <= 6 else { return false }
            return pending.allSatisfy { $0 is String }
        case "history":
            guard row["empty"] is NSNull || row["empty"] is String else { return false }
            return items(0...6) { item in
                (item["at"] is NSNull || integer(item["at"]) != nil) && ["when", "amount", "where", "label"].allSatisfy { item[$0] is NSNull || item[$0] is String }
                    && (item["delta"] is NSNull || number(item["delta"])) && bool(item["elsewhere"]) != nil
            }
        case "image":
            return tone(row["source"], ["thumbnail", "strip"]) && (row["url"] is NSNull || row["url"] is String) && row["alt"] is String
                && nullableText(row["title"], 32) && nullableText(row["detail"], 40)
        case "chips": return items(1...4) { validChip($0) }
        case "list":
            return bool(row["pair"]) != nil && bool(row["oneLine"]) != nil && items(1...4) { item in
                item["id"] is String && icon(item["icon"], nullable: false) && text(item["text"], 0...32) != nil && nullableText(item["detail"], 24)
            }
        case "note": return text(row["text"], 0...140) != nil && tone(row["tone"], ["neutral", "info", "attention"]) && icon(row["icon"])
        case "divider": return true
        default: return false
        }
    }

    private static func validLines(_ value: Any?) -> Bool {
        guard let lines = value as? [Any], lines.count <= 2 else { return false }
        return lines.allSatisfy { line in
            guard let line = line as? [String: Any], Set(line.keys) == ["icon", "text"] else { return false }
            return icon(line["icon"], nullable: false) && text(line["text"], 0...40) != nil
        }
    }

    /// `PlainLineSchema(10)`: trimmed, 1 to 10 characters, no controls, line separators or bidi marks.
    private static func validLane(_ value: Any) -> Bool {
        guard let trimmed = (value as? String).map(jsTrim) else { return false }
        let lane = trimmed.precomposedStringWithCanonicalMapping
        guard (1...10).contains(lane.utf16.count) else { return false }
        return !lane.unicodeScalars.contains { (0...0x1f).contains($0.value) || (0x7f...0x9f).contains($0.value) || [0x2028, 0x2029].contains($0.value) || (0x202a...0x202e).contains($0.value) || (0x2066...0x2069).contains($0.value) }
    }

    /// `DisplayBrandingSchema`, nullable and optional: strict keys, a trimmed name of 1 to 120, `#rrggbb` or null, 64 hex or null.
    private static func validBranding(_ value: Any?) -> Bool {
        guard let value, !(value is NSNull) else { return true }
        guard let branding = value as? [String: Any], Set(branding.keys) == ["name", "accent", "logoSha"],
              let name = (branding["name"] as? String).map(jsTrim), (1...120).contains(name.utf16.count) else { return false }
        func matches(_ key: String, _ pattern: String) -> Bool {
            if branding[key] is NSNull { return true }
            return (branding[key] as? String)?.range(of: pattern, options: .regularExpression) != nil
        }
        return matches("accent", "^#[0-9a-fA-F]{6}$") && matches("logoSha", "^[0-9a-f]{64}$")
    }

    /// `String.prototype.trim`: WhiteSpace and LineTerminator, so U+FEFF goes and U+0085 stays.
    private static let jsWhitespace: Set<UInt32> = Set([
        0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff
    ] as [UInt32] + Array(0x2000...0x200a))

    static func jsTrim(_ string: String) -> String {
        var scalars = Substring(string).unicodeScalars
        while let first = scalars.first, jsWhitespace.contains(first.value) { scalars.removeFirst() }
        while let last = scalars.last, jsWhitespace.contains(last.value) { scalars.removeLast() }
        return String(scalars)
    }

    private static func text(_ value: Any?, _ length: ClosedRange<Int>) -> String? {
        guard let string = value as? String, length.contains(string.utf16.count) else { return nil }
        return string
    }

    private static func nullableText(_ value: Any?, _ max: Int) -> Bool {
        value is NSNull || text(value, 0...max) != nil
    }

    private static func bool(_ value: Any?) -> Bool? {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
        return number.boolValue
    }

    /// A JSON integer: not a Bool, and no fraction (`2.0` is 2, as in JavaScript).
    private static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double == double.rounded(), abs(double) <= 9_007_199_254_740_991 else { return nil }
        return Int(double)
    }
}

/// The level a role page's hello gave, for the document that is on screen. A hello from the document being left, which
/// can arrive after the next navigation started, is ignored; the level is forgotten again when the new document commits.
struct DisplayHelloState {
    private(set) var level: Int?
    private var committed = false

    mutating func started() { level = nil; committed = false }
    mutating func didCommit() { level = nil; committed = true }
    mutating func hello(_ json: String) {
        guard committed else { return }
        level = CustomerDisplayLevel.level(fromHello: json)
    }
}
