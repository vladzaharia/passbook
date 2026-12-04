import Foundation

/// Where the locked identity lives between launches.
protocol DeviceModeStoring: AnyObject {
    var identity: LockedIdentity? { get set }
}

/// The shell's own authenticated read of `GET /scan/device/type`.
@MainActor
protocol ModeReading {
    func read() async -> ModeRead
}

/// The single-app lock as the OS reports it, never as the shell remembers it.
@MainActor
protocol DeviceLocking: AnyObject {
    var state: (lock: DeviceModeLock, support: DeviceModeLockSupport) { get }
    /// Asks for Autonomous Single App Mode. True only when the OS accepted it.
    func request() async -> Bool
    func end() async
}

/// What the profile touches: UIKit, the web view, handlers and the page.
@MainActor
protocol DeviceModePlatform: AnyObject {
    func apply(_ profile: DeviceModeProfile)
    /// Every `DeviceModeTeardownStep`, in order. Runs no wipe.
    func teardownSteps()
    /// Every `DeviceModeWipeStep`, then back to `/scan`.
    func wipe() async
    func send(_ event: DeviceModeEvent)
    /// `lockChanged`: the OS lock state, read when sent.
    func sendLockChanged(lock: DeviceModeLock, support: DeviceModeLockSupport)
}

/// The `deviceMode` event the page folds into `applied`.
struct DeviceModeEvent: Equatable {
    var id: String?
    var type: DeviceType?
    var configEpoch: Int?
    var suspended: Bool?
    var lock: DeviceModeLock
    var lockSupport: DeviceModeLockSupport
    var ok: Bool
    var code: DeviceModeCode?

    var fields: [String: Any] {
        var out: [String: Any] = ["event": "deviceMode", "lock": lock.rawValue, "lockSupport": lockSupport.rawValue, "ok": ok]
        if let id { out["id"] = id }
        if let type { out["type"] = type.rawValue }
        if let configEpoch { out["configEpoch"] = configEpoch }
        if let suspended { out["suspended"] = suspended }
        if let code { out["code"] = code.rawValue }
        return out
    }
}

/// Decides the profile. The mode comes from the shell's own read and the persisted identity; nothing a page
/// sends reaches here except the hint that asks for another read.
@MainActor
final class DeviceModeController {
    private let store: DeviceModeStoring
    private let reader: ModeReading
    private let lock: DeviceLocking
    private unowned let platform: DeviceModePlatform
    private(set) var profile: DeviceModeProfile
    private(set) var appliedType: DeviceType?
    private(set) var lastEvent: DeviceModeEvent?

    init(store: DeviceModeStoring, reader: ModeReading, lock: DeviceLocking, platform: DeviceModePlatform) {
        self.store = store
        self.reader = reader
        self.lock = lock
        self.platform = platform
        if let identity = store.identity {
            // An identity this build cannot name still locks: fail closed.
            let type = DeviceType(rawValue: identity.type) ?? .kiosk
            profile = DeviceModeProfile.profile(for: type)
            appliedType = type
        } else {
            profile = .unmanaged
        }
    }

    var identity: LockedIdentity? { store.identity }
    var lockState: (lock: DeviceModeLock, support: DeviceModeLockSupport) { lock.state }

    /// Cold start, before the page loads: the persisted profile, applied with no network.
    func applyPersisted() {
        platform.apply(profile)
    }

    /// After the page is loading: ask the OS for the lock a persisted profile calls for, then read the type.
    func start() async {
        await enterLockIfNeeded()
        await refresh()
    }

    /// The OS lock changed under us. A locking profile asks for it again; the page hears either way.
    func lockChanged() async {
        await enterLockIfNeeded()
        let state = lock.state
        platform.sendLockChanged(lock: state.lock, support: state.support)
    }

    /// A main-frame load started: teardown, then the current profile again.
    func pageStarted() {
        platform.teardownSteps()
        platform.apply(profile)
    }

    /// Reads are serialised: a second request waits for the first, so two reads never race a release.
    func refresh(id: String? = nil) async {
        let previous = pending
        let task = Task { @MainActor in
            await previous?.value
            let event = await self.handle(await self.reader.read(), id: id)
            self.lastEvent = event
            self.platform.send(event)
        }
        pending = task
        await task.value
    }
    private var pending: Task<Void, Never>?

    func handle(_ read: ModeRead, id: String?) async -> DeviceModeEvent {
        switch read {
        case .type(let deviceId, let orgId, let type, let epoch, let suspended):
            return await handleType(read, deviceId: deviceId, orgId: orgId, type: type, epoch: epoch, suspended: suspended, id: id)
        case .unauthorized:
            if DeviceModeRules.releasesLock(read, locked: store.identity) {
                await release(wipe: true)
                return event(id: id, ok: false, code: .noCredential)
            }
            // `removed`, another device and any other 401 keep the lock and wipe nothing.
            return event(id: id, ok: false, code: .readFailed)
        case .failed(let code):
            return event(id: id, ok: false, code: code)
        }
    }

    private func handleType(_ read: ModeRead, deviceId: String, orgId: String, type: DeviceType,
                            epoch: Int, suspended: Bool, id: String?) async -> DeviceModeEvent {
        let target = DeviceModeProfile.profile(for: type)
        if let locked = store.identity {
            if DeviceModeRules.releasesLock(read, locked: locked) {
                // Switched in place by an admin: the credential stays, so no wipe and no re-pair.
                await release(wipe: false)
                platform.apply(target)
                appliedType = type
                profile = target
                return event(id: id, type: type, epoch: epoch, suspended: suspended)
            }
            guard deviceId == locked.deviceId, orgId == locked.orgId else {
                // The page swapped the cookie, or the tablet was re-paired: the stored profile and lock stay.
                return event(id: id, ok: false, code: .readFailed)
            }
            if appliedType != type { platform.teardownSteps() }
            store.identity = LockedIdentity(deviceId: locked.deviceId, orgId: locked.orgId, type: type.rawValue, configEpoch: epoch)
        } else if target.locks {
            if appliedType != type { platform.teardownSteps() }
            store.identity = DeviceModeRules.nextIdentity(locked: nil, read: read)
        } else if appliedType != type {
            platform.teardownSteps()
        }
        platform.apply(target)
        appliedType = type
        profile = target
        await enterLockIfNeeded()
        return event(id: id, type: type, epoch: epoch, suspended: suspended)
    }

    /// Persisted state goes first, so a kill in the middle leaves a shell that is not locked to a lost credential.
    private func release(wipe: Bool) async {
        platform.teardownSteps()
        store.identity = nil
        await lock.end()
        if wipe { await platform.wipe() }
        platform.apply(.unmanaged)
        profile = .unmanaged
        appliedType = nil
    }

    private func enterLockIfNeeded() async {
        guard profile.locks, lock.state.lock == .none else { return }
        _ = await lock.request()
    }

    private func event(id: String?, type: DeviceType? = nil, epoch: Int? = nil, suspended: Bool? = nil,
                       ok: Bool = true, code: DeviceModeCode? = nil) -> DeviceModeEvent {
        let state = lock.state
        return DeviceModeEvent(id: id, type: type, configEpoch: epoch, suspended: suspended, lock: state.lock,
                               lockSupport: state.support, ok: ok, code: ok ? nil : code)
    }
}
