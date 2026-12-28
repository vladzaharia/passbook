import Foundation

/// Values from the page are claims. A native provider must authenticate the intent and its reader binding.
struct SharedCaptureIntent: Equatable {
    let idempotencyKey: String
    let actionId: String
    let expiresAt: Int
    let signature: String
}

enum SharedCaptureCommand {
    case capture(id: String, intent: SharedCaptureIntent)
    case cancel(id: String)

    private static let uuid = #"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-7[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$"#
    private static let encoded = #"^[A-Za-z0-9_-]+$"#
    static let maxIntentWindowMs = 300_000
    static let maxCaptureMs = 60_000
    private static let maxSafe = 9_007_199_254_740_991.0

    static func validId(_ value: Any?) -> String? {
        guard let value = value as? String, value.range(of: uuid, options: .regularExpression) != nil else { return nil }
        return value
    }

    static func parse(_ body: [String: Any], now: Int) -> SharedCaptureCommand? {
        guard let version = integer(body["version"]), version == 2,
              let id = validId(body["id"]),
              let op = body["op"] as? String else { return nil }
        if op == "sharedSunCancel" {
            return Set(body.keys) == ["version", "op", "id"] ? .cancel(id: id) : nil
        }
        guard op == "sharedSunCapture", Set(body.keys) == ["version", "op", "id", "intent"],
              let value = body["intent"] as? [String: Any],
              Set(value.keys) == ["idempotencyKey", "actionId", "expiresAt", "signature"],
              let key = value["idempotencyKey"] as? String, key.range(of: uuid, options: .regularExpression) != nil,
              key.lowercased() != id.lowercased(),
              let action = value["actionId"] as? String, (1...32).contains(action.count),
              let expires = integer(value["expiresAt"]), expires > now, expires - now <= maxIntentWindowMs,
              let signature = value["signature"] as? String, token(signature, count: 43) else { return nil }
        return .capture(id: id, intent: SharedCaptureIntent(idempotencyKey: key, actionId: action, expiresAt: expires, signature: signature))
    }

    static func token(_ value: String, count: Int) -> Bool {
        value.utf8.count == count && value.range(of: encoded, options: .regularExpression) != nil
    }

    static func canonical(_ value: String, count: Int? = nil) -> Bool {
        guard !value.isEmpty, (count == nil || value.utf8.count == count),
              value.range(of: encoded, options: .regularExpression) != nil else { return false }
        let padded = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            + String(repeating: "=", count: (4 - value.utf8.count % 4) % 4)
        return Data(base64Encoded: padded)?.base64URL == value
    }

    private static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let n = number.doubleValue
        guard n >= 0, n <= maxSafe, n == n.rounded() else { return nil }
        return Int(n)
    }
}

/// The path is taken from native navigation state, never from a bridge message.
enum SharedCaptureSurface: Equatable {
    case scanner(String)
    case holderAccount
    case holderPass(String)
}

enum SharedCapturePaths {
    static func raw(_ url: URL?) -> String? {
        guard let url, NavigationPolicy.isBridgeURL(url, debugOrigin: nil),
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath else { return nil }
        return path
    }

    static func surface(recorded: String?, current url: URL?) -> SharedCaptureSurface? {
        guard let path = raw(url), path == recorded else { return nil }
        if path == "/scan" || path.hasPrefix("/scan/") { return .scanner(path) }
        if path == "/account" { return .holderAccount }
        let prefix = "/passes/"
        guard path.hasPrefix(prefix) else { return nil }
        let id = String(path.dropFirst(prefix.count))
        guard id.range(of: #"^[A-Za-z0-9_-]{1,64}$"#, options: .regularExpression) != nil else { return nil }
        return .holderPass(id)
    }
}

/// A verified native lease, never assembled from bridge fields. The issuer and all generations are pinned.
struct SharedReaderLease: Equatable {
    let mode: String
    let orgId: String
    let scannerId: String
    let sessionId: String
    let actorDigest: String
    let readerId: String
    let holderPassId: String?
    let readerGeneration: UInt32
    let writerGeneration: UInt32
    let issuerPin: String
    let intent: SharedCaptureIntent
    let expiresAt: Int

    func valid(for requested: SharedCaptureIntent, surface: SharedCaptureSurface, now: Int) -> Bool {
        let routeOK: Bool
        switch surface {
        case .scanner: routeOK = holderPassId == nil && requested.actionId == "check_in"
        case .holderAccount:
            routeOK = requested.actionId == "handover" && Self.validPass(holderPassId)
        case .holderPass(let id):
            routeOK = requested.actionId == "handover" && Self.validPass(holderPassId) && holderPassId == id
        }
        return routeOK && mode == "test" && intent == requested && expiresAt > now && expiresAt <= requested.expiresAt
            && readerGeneration > 0 && writerGeneration > 0
            && [orgId, scannerId, sessionId, readerId].allSatisfy { (1...64).contains($0.utf8.count) }
            && actorDigest.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil
            && (SharedCaptureCommand.token(issuerPin, count: 43)
                || issuerPin.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil)
    }

    private static func validPass(_ id: String?) -> Bool {
        guard let id else { return false }
        return id.range(of: #"^[A-Za-z0-9_-]{1,64}$"#, options: .regularExpression) != nil
    }
}

/// Only these fields cross the bridge; no provider-defined dictionary can smuggle raw data or keys.
struct SharedReaderEnvelope {
    let readerId: String
    let readerGeneration: UInt32
    let ephemeral: String
    let iv: String
    let ciphertext: String
    let signature: String

    func wire(for lease: SharedReaderLease) -> [String: Any]? {
        guard readerId == lease.readerId, readerGeneration == lease.readerGeneration,
              SharedCaptureCommand.canonical(ephemeral, count: 87), SharedCaptureCommand.canonical(iv, count: 16),
              (24...2048).contains(ciphertext.utf8.count),
              SharedCaptureCommand.canonical(ciphertext),
              SharedCaptureCommand.canonical(signature, count: 86) else { return nil }
        return ["version": 1, "readerId": readerId, "readerGeneration": readerGeneration,
                "ephemeral": ephemeral, "iv": iv, "ciphertext": ciphertext, "signature": signature]
    }
}
