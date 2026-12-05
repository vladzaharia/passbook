import Foundation

// The native check of a tag hold (G-1). The hold id a page names is a claim: the shell fetches the hold itself,
// from its pinned origin with the device cookie, and a Swift copy of `parseTagHold` and `verifyTagHold`
// (`src/shared/contracts/nfc-tag-writes.ts`, checked against `test/vectors/tag-hold.json`) decides. Anything
// that is not a live hold of this tag fails closed as `HOLD_UNVERIFIED`. A hold's id, UID and `chip` are never
// logged.

enum HoldPurpose: String, Sendable { case rekey, blank }

/// The challenge and part 2 hash a `blank` hold binds. Only the lift (I9b) reads them; I9 keeps them to refuse a change.
struct HoldBind: Equatable, Sendable {
    let challenge: String
    let part2Sha256: String
}

/// Why a hold was refused: the `code` of `tagHoldFailed`.
enum HoldRefusal: String, Error, Sendable {
    case unverified = "HOLD_UNVERIFIED"
    case uidMismatch = "HOLD_UID_MISMATCH"
    case intentMismatch = "HOLD_INTENT_MISMATCH"
    case expired = "HOLD_EXPIRED"
    case notRead = "SESSION_NOT_READ"
}

/// What a verified hold allows. `expiresAt` is device wall time with the five-minute cap applied.
struct HoldVerdict: Equatable, Sendable {
    let lock: TagLock
    let expiresAt: Int
    let purpose: HoldPurpose?
    let bind: HoldBind?
}

/// A hold that parsed strictly.
struct TagHoldDoc: Equatable, Sendable {
    let id: String
    let intent: ReaderIntent
    let uid: String
    let lock: TagLock
    let expiresAt: Int
    let purpose: HoldPurpose?
    let bind: HoldBind?
}

enum TagHoldCheck {
    /// The longest a native hold check keeps a window open (`TAG_HOLD_MAX_WINDOW_MS`).
    static let maxWindowMs = 5 * 60_000
    static let maxSafeInteger = 9_007_199_254_740_991.0

    private static let keys: Set<String> = ["id", "intent", "uid", "chip", "lock", "expiresAt", "state", "purpose", "challenge", "part2Sha256"]

    /// `parseTagHold`: the 200 body, or nil. Strict: the exact key set, `state` exactly `started`, `expiresAt` a
    /// non-negative integer (no boolean, fraction or string), the bind rules of the contract.
    static func parse(_ value: Any?) -> TagHoldDoc? {
        guard let body = value as? [String: Any], Set(body.keys).isSubset(of: keys),
              let id = body["id"] as? String, (1...64).contains(id.count),
              let intentName = body["intent"] as? String, intentName == "write" || intentName == "program",
              let intent = ReaderIntent(rawValue: intentName),
              let uid = body["uid"] as? String, [8, 14, 16, 20].contains(uid.count), isHex(uid),
              let lockName = body["lock"] as? String, let lock = TagLock(rawValue: lockName),
              let expiresAt = integer(body["expiresAt"]),
              body["state"] as? String == "started" else { return nil }
        if let chip = body["chip"] {
            guard let chip = chip as? String, chip.count <= 40, chip.utf8.allSatisfy({ (0x20...0x7E).contains($0) }) else { return nil }
        }
        var purpose: HoldPurpose?
        if let raw = body["purpose"] {
            guard let name = raw as? String, let parsed = HoldPurpose(rawValue: name) else { return nil }
            purpose = parsed
        }
        let challenge = body["challenge"], hash = body["part2Sha256"]
        guard (challenge == nil) == (hash == nil) else { return nil }
        var bind: HoldBind?
        if let challenge, let hash {
            guard let challenge = challenge as? String, challenge.count == 32, isHex(challenge),
                  let hash = hash as? String, hash.count == 64, isHex(hash), purpose != nil else { return nil }
            bind = HoldBind(challenge: challenge, part2Sha256: hash)
        }
        guard purpose == nil || intent == .program else { return nil }
        return TagHoldDoc(id: id, intent: intent, uid: uid, lock: lock, expiresAt: expiresAt, purpose: purpose, bind: bind)
    }

    /// `verifyTagHold`: id, intent, UID (case-insensitive), a program hold with a lock, then the window.
    static func verify(_ hold: TagHoldDoc, id: String, intent: ReaderIntent, uid: String, nowMs: Int) -> Result<HoldVerdict, HoldRefusal> {
        guard hold.id == id else { return .failure(.unverified) }
        guard hold.intent == intent else { return .failure(.intentMismatch) }
        guard hold.uid.uppercased() == uid.uppercased() else { return .failure(.uidMismatch) }
        if hold.intent == .program, hold.lock != .none { return .failure(.unverified) }
        guard hold.expiresAt > nowMs else { return .failure(.expired) }
        return .success(HoldVerdict(lock: hold.lock, expiresAt: min(hold.expiresAt, nowMs + maxWindowMs), purpose: hold.purpose, bind: hold.bind))
    }

    private static func isHex(_ text: String) -> Bool {
        text.utf8.allSatisfy { ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x41 && $0 <= 0x46) || ($0 >= 0x61 && $0 <= 0x66) }
    }

    private static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double >= 0, double <= maxSafeInteger, double == double.rounded() else { return nil }
        return Int(double)
    }
}

/// The source of the hold document. The shell's real one is `HoldFetcher`; a nil answer is unverified.
@MainActor
protocol HoldFetching {
    func fetch(id: String, uid: String) async -> TagHoldDoc?
}

/// `GET /api/v1/scan/tags/writes/{id}/hold` on the app origin only, with the device cookie from the app's own web
/// data store and the held tag's UID in `x-tag-uid`. No redirect, no cache, no shared cookie jar. Trust is the
/// system's. The server answers 200 only for a live hold of this scanner whose tag is this UID; anything else (a
/// 404, another status, a redirect, a network error, a body that does not parse) is nil.
@MainActor
struct HoldFetcher: HoldFetching {
    static let uidHeader = "x-tag-uid"
    private static let idPattern = #"^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"#

    let origin: () -> URL
    let cookies: () async -> [HTTPCookie]
    var send: (URLRequest) async -> (status: Int, redirected: Bool, contentType: String?, body: Data)? = { await URLModeReader.live($0) }

    func fetch(id: String, uid: String) async -> TagHoldDoc? {
        // The id is a UUIDv7, nothing else: a page cannot steer the path with `..` or `/`.
        guard id.range(of: Self.idPattern, options: .regularExpression) != nil,
              [8, 14, 16, 20].contains(uid.count), uid.allSatisfy(\.isHexDigit) else { return nil }
        let base = origin()
        guard let host = base.host, let url = URL(string: "/api/v1/scan/tags/writes/\(id)/hold", relativeTo: base)?.absoluteURL else { return nil }
        guard let token = await cookies().first(where: { URLModeReader.isDeviceCookie($0, host: host) }) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 10)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("\(URLModeReader.cookieName)=\(token.value)", forHTTPHeaderField: "Cookie")
        request.setValue(uid, forHTTPHeaderField: Self.uidHeader)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let answer = await send(request), answer.status == 200, !answer.redirected,
              let json = try? JSONSerialization.jsonObject(with: answer.body, options: [.fragmentsAllowed]) else { return nil }
        return TagHoldCheck.parse(json)
    }
}
