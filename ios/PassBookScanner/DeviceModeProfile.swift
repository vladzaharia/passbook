import Foundation

/// The device-mode rules, mirrored from `src/shared/contracts/native-device-{mode,policy}.ts` (the contract is
/// the source; this file never loosens it). Pure: no UIKit, no I/O, so every rule is unit tested.

enum DeviceType: String, CaseIterable, Equatable {
    case scanner, `operator`, customer, monitor, kiosk
}

/// Why a `deviceMode` event has `ok: false`.
enum DeviceModeCode: String, Equatable {
    case unsupported = "UNSUPPORTED"
    case noCredential = "NO_CREDENTIAL"
    case readFailed = "READ_FAILED"
    case unknownType = "UNKNOWN_TYPE"
    case lockFailed = "LOCK_FAILED"
}

/// What the OS says about the single-app lock. `lockChanged` and `deviceMode` carry these names.
enum DeviceModeLock: String, Equatable { case none, guided, asam, pinned, lockTask }
enum DeviceModeLockSupport: String, Equatable { case auto, manual, none }

struct DeviceModeProfile: Equatable {
    enum Lock: Equatable { case enter, leave }
    enum Awake: Equatable { case armed, foreground, always }
    enum Bars: Equatable { case shown, hidden }
    enum Secondaries: Equatable { case preset, off }
    enum Navigation: Equatable { case app, scanOnly }
    enum Ops: Equatable { case any, list(Set<String>) }

    let lock: Lock
    let awake: Awake
    let bars: Bars
    let secondaries: Secondaries
    let navigation: Navigation
    let ops: Ops

    /// Kiosk, Customer screen and Monitor. An entry is `name` or `name:intent`; default deny.
    static let lockedAllowedOps: Set<String> = [
        "hello", "start", "stop", "result", "haptic", "scanAck", "revise", "dropped", "nfcRead", "tagRead", "tagCancel", "crashReportsAck", "deviceMode",
        "readerDiscover", "readerPair", "readerForget", "readerMode", "readerCardDone",
        "readerArm:read", "tagSession:read", "tagSessionEnd", "brightness", "sharedSunCapture", "sharedSunCancel"
    ]

    private static let locked = DeviceModeProfile(lock: .enter, awake: .always, bars: .hidden, secondaries: .off,
                                                   navigation: .scanOnly, ops: .list(lockedAllowedOps))

    /// Keyed on the stored type, never the view: a lapsed Kiosk keeps its lock.
    static func profile(for type: DeviceType) -> DeviceModeProfile {
        switch type {
        case .scanner:
            return DeviceModeProfile(lock: .leave, awake: .armed, bars: .shown, secondaries: .preset, navigation: .app, ops: .any)
        case .operator:
            return DeviceModeProfile(lock: .leave, awake: .foreground, bars: .shown, secondaries: .preset, navigation: .app, ops: .any)
        case .customer, .monitor, .kiosk:
            return locked
        }
    }

    /// Nothing persisted and no read yet: the staff app as it always was.
    static let unmanaged = profile(for: .scanner)

    var locks: Bool { lock == .enter }

    /// Whether the page may send this op. A non-string `intent` is refused; `tagSession` with none means `read`.
    func allows(op: String, body: [String: Any]) -> Bool {
        // The backlight is page-owned only on the locking types; staff types refuse it although `ops` is any.
        if op == "brightness", !locks { return false }
        guard case .list(let allowed) = ops else { return true }
        if op == "sharedSunCapture" || op == "sharedSunCancel" { return allowed.contains(op) }
        let raw = body["intent"]
        if raw != nil, !(raw is String) { return false }
        let intent = raw as? String
        if op == "tagSession" { return allowed.contains("tagSession:\(intent ?? "read")") }
        if let intent { return allowed.contains("\(op):\(intent)") }
        return allowed.contains(op)
    }
}

/// The steps the shell runs on every type change and main-frame reload (no wipe among them).
enum DeviceModeTeardownStep: CaseIterable {
    case disarmScan, endNfcSession, stopReaders, dismissHelpAlert, dismissAuthSheet, closeSecondaryWebViews, dropKeepAwake, restoreBrightness
}

/// Only when the lock is released by `unpaired`, or the credential is lost, never on a reload.
enum DeviceModeWipeStep: CaseIterable {
    case cookie, websiteData, pushToken, offlineQueue, cachedRosters
}

/// The device and org the shell locked.
struct LockedIdentity: Codable, Equatable {
    let deviceId: String
    let orgId: String
    var type: String
    var configEpoch: Int
}

/// What the shell's own read returned.
enum ModeRead: Equatable {
    enum Reason: String, Equatable { case unpaired, removed }
    case type(deviceId: String, orgId: String, type: DeviceType, configEpoch: Int, suspended: Bool, replaces: String? = nil)
    case unauthorized(reason: Reason, deviceId: String, orgId: String?)
    case failed(DeviceModeCode)
}

enum DeviceModeRules {
    /// A read releases the lock only for the locked device and org: a `leave` type, or `unpaired`. Everything
    /// else (other device or org, nothing locked, `removed`, failed, lapsed plan) keeps it.
    static func releasesLock(_ read: ModeRead, locked: LockedIdentity?, dedicated: Bool = false) -> Bool {
        guard let locked else { return false }
        switch read {
        case .type(let deviceId, let orgId, let type, _, _, _):
            return deviceId == locked.deviceId && orgId == locked.orgId
                && DeviceModeProfile.profile(for: type).lock == .leave && !DedicatedLock.holds(type, dedicated: dedicated)
        case .unauthorized(let reason, let deviceId, let orgId):
            return reason == .unpaired && deviceId == locked.deviceId && (orgId == nil || orgId == locked.orgId)
        case .failed:
            return false
        }
    }

    /// Replacement rebind: a `type` read for another device in the locked org that names the locked device in
    /// `replaces` moves the lock to that device. Nothing else does; after it the read matches and this is nil.
    static func rebound(locked: LockedIdentity?, read: ModeRead) -> LockedIdentity? {
        guard let locked, case .type(let deviceId, let orgId, let type, let epoch, _, let replaces) = read,
              deviceId != locked.deviceId, replaces == locked.deviceId, orgId == locked.orgId else { return nil }
        return LockedIdentity(deviceId: deviceId, orgId: locked.orgId, type: type.rawValue, configEpoch: epoch)
    }

    /// An identity once stored is never replaced while locked; only an unlocked shell adopts one.
    static func nextIdentity(locked: LockedIdentity?, read: ModeRead, dedicated: Bool = false) -> LockedIdentity? {
        if let locked { return locked }
        guard case .type(let deviceId, let orgId, let type, let epoch, _, _) = read,
              DeviceModeProfile.profile(for: type).locks || DedicatedLock.holds(type, dedicated: dedicated) else { return nil }
        return LockedIdentity(deviceId: deviceId, orgId: orgId, type: type.rawValue, configEpoch: epoch)
    }
}

/// Strict parse of the read: anything that is not exactly the 200 or the 401 problem is `failed`.
enum ModeResponseParser {
    private static let okKeys: Set<String> = ["deviceId", "orgId", "type", "configEpoch", "suspended"]
    private static let okKeysReplacing = okKeys.union(["replaces"])

    static func parse(status: Int, redirected: Bool, contentType: String?, body: Data) -> ModeRead {
        if redirected { return .failed(.readFailed) }
        guard let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] else { return .failed(.readFailed) }
        let mime = contentType?.split(separator: ";").first?.trimmingCharacters(in: .whitespaces).lowercased()
        switch status {
        case 200:
            guard mime == "application/json", Set(object.keys) == (object["replaces"] == nil ? okKeys : okKeysReplacing),
                  let deviceId = id(object["deviceId"]), let orgId = id(object["orgId"]),
                  let raw = object["type"] as? String,
                  let epoch = int(object["configEpoch"]), epoch >= 0,
                  let suspended = bool(object["suspended"]) else { return .failed(.readFailed) }
            guard let type = DeviceType(rawValue: raw) else { return .failed(.unknownType) }
            var replaces: String?
            if let value = object["replaces"] {
                guard let parsed = id(value) else { return .failed(.readFailed) }
                replaces = parsed
            }
            return .type(deviceId: deviceId, orgId: orgId, type: type, configEpoch: epoch, suspended: suspended, replaces: replaces)
        case 401:
            guard mime == "application/problem+json",
                  object["type"] is String, object["title"] is String, object["detail"] is String,
                  int(object["status"]) != nil, object["code"] as? String == "SCANNER_REVOKED",
                  let raw = object["reason"] as? String, let reason = ModeRead.Reason(rawValue: raw),
                  let deviceId = id(object["deviceId"]) else { return .failed(.readFailed) }
            var orgId: String?
            if let value = object["orgId"] {
                guard let parsed = id(value) else { return .failed(.readFailed) }
                orgId = parsed
            }
            return .unauthorized(reason: reason, deviceId: deviceId, orgId: orgId)
        default:
            return .failed(.readFailed)
        }
    }

    private static func id(_ value: Any?) -> String? {
        guard let text = value as? String, (1...64).contains(text.count) else { return nil }
        return text
    }

    private static func isBool(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) == CFBooleanGetTypeID()
    }

    private static func bool(_ value: Any?) -> Bool? { isBool(value) ? (value as? Bool) : nil }

    private static func int(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, !isBool(value), number.doubleValue == Double(number.intValue) else { return nil }
        return number.intValue
    }
}
