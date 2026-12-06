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
    /// The OS reported a Guided Access status change.
    func statusChanged()
}

extension DeviceLocking {
    func statusChanged() {}
}

/// What the profile touches: UIKit, the web view, handlers and the page.
@MainActor
protocol DeviceModePlatform: AnyObject {
    func apply(_ profile: DeviceModeProfile)
    /// Every `DeviceModeTeardownStep`, in order. Runs no wipe.
    func teardownSteps()
    /// Stops the page and blanks it, so nothing live can write its state back while the data goes.
    func unloadPage() async
    /// Every `DeviceModeWipeStep`. Does not reload.
    func wipe() async
    /// Back to `/scan`.
    func returnToScan()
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
    private let dedicated: () -> Bool
    private let now: () -> Date
    private var backoff = LockRequestBackoff()
    private(set) var profile: DeviceModeProfile
    private(set) var appliedType: DeviceType?
    private(set) var lastEvent: DeviceModeEvent?

    init(store: DeviceModeStoring, reader: ModeReading, lock: DeviceLocking, platform: DeviceModePlatform,
         dedicated: @escaping () -> Bool = { false }, now: @escaping () -> Date = Date.init) {
        self.dedicated = dedicated
        self.now = now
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
        // An unmanaged profile with the OS still in our ASAM session: a release was cut short. End it.
        if !profile.locks, store.identity == nil, lock.state.lock == .asam {
            let ending = Task { @MainActor in await self.lock.end() }
            self.ending = ending
            await ending.value
            self.ending = nil
        }
        await enterLockIfNeeded()
        await refresh()
    }

    /// Back in the foreground: a dedicated device asks again for a session the OS dropped, then reads.
    func foreground() async {
        await enterLockIfNeeded()
        await refresh()
    }

    /// The OS lock changed under us. A locking profile asks for it again; the page hears either way.
    func lockChanged() async {
        lock.statusChanged()
        await enterLockIfNeeded()
        let state = lock.state
        platform.sendLockChanged(lock: state.lock, support: state.support)
    }

    /// A main-frame load started: teardown, then the current profile again.
    func pageStarted() {
        platform.teardownSteps()
        platform.apply(profile)
    }

    /// Reads are serialised: a second request waits for the first, so two reads never race a release. Hints
    /// that arrive while a read is running share one queued read, so a page loop cannot build a queue.
    func refresh(id: String? = nil) async {
        if let queued {
            queued.ids.append(id)
            await queued.task?.value
            return
        }
        if let inFlight {
            let batch = Batch(ids: [id])
            queued = batch
            let task = Task { @MainActor in
                await inFlight.value
                self.queued = nil
                await self.begin(ids: batch.ids).value
            }
            batch.task = task
            await task.value
            return
        }
        await begin(ids: [id]).value
    }

    private final class Batch {
        var ids: [String?]
        var task: Task<Void, Never>?
        init(ids: [String?]) { self.ids = ids }
    }
    private var inFlight: Task<Void, Never>?
    private var queued: Batch?

    private func begin(ids: [String?]) -> Task<Void, Never> {
        let task = Task { @MainActor in
            let event = await self.handle(await self.reader.read(), id: ids.first ?? nil)
            self.lastEvent = event
            self.platform.send(event)
            for extra in ids.dropFirst() {
                var copy = event
                copy.id = extra
                self.platform.send(copy)
            }
            self.inFlight = nil
        }
        inFlight = task
        return task
    }

    func handle(_ read: ModeRead, id: String?) async -> DeviceModeEvent {
        switch read {
        case .type(let deviceId, let orgId, let type, let epoch, let suspended, _):
            return await handleType(read, deviceId: deviceId, orgId: orgId, type: type, epoch: epoch, suspended: suspended, id: id)
        case .unauthorized(_, let deviceId, let orgId):
            if DeviceModeRules.releasesLock(read, locked: store.identity, dedicated: dedicated()) {
                await release(wipe: true)
                return event(id: id, ok: false, code: .noCredential)
            }
            if isForeign(deviceId: deviceId, orgId: orgId) {
                await clearForeignSession()
                return event(id: id, ok: false, code: .readFailed)
            }
            // `removed` and any other 401 keep the lock and wipe nothing.
            return event(id: id, ok: false, code: .readFailed)
        case .failed(let code):
            if code == .noCredential, store.identity != nil {
                // A dedicated device holds no lock without its credential, however often it was wiped; a Kiosk keeps its own.
                if !profile.locks {
                    await clearSession()
                    await release(wipe: false)
                } else if !credentialWiped {
                    // The credential is gone while locked: its data goes, the lock and identity stay.
                    credentialWiped = true
                    await clearSession()
                }
            }
            return event(id: id, ok: false, code: code)
        }
    }

    private func handleType(_ read: ModeRead, deviceId: String, orgId: String, type: DeviceType,
                            epoch: Int, suspended: Bool, id: String?) async -> DeviceModeEvent {
        let target = DeviceModeProfile.profile(for: type)
        if var locked = store.identity {
            if let rebound = DeviceModeRules.rebound(locked: locked, read: read) {
                // The server says this device replaces the locked one: one write moves the identity, nothing is wiped.
                store.identity = rebound
                locked = rebound
            }
            if DeviceModeRules.releasesLock(read, locked: locked, dedicated: dedicated()) {
                // Switched in place by an admin: the credential stays, so no wipe and no re-pair.
                await release(wipe: false)
                platform.apply(target)
                appliedType = type
                profile = target
                return event(id: id, type: type, epoch: epoch, suspended: suspended)
            }
            guard deviceId == locked.deviceId, orgId == locked.orgId else {
                // The tablet was re-paired under the lock: the stored profile and lock stay, the foreign page does not.
                await clearForeignSession()
                return event(id: id, ok: false, code: .readFailed)
            }
            credentialWiped = false
            if appliedType != type { platform.teardownSteps() }
            store.identity = LockedIdentity(deviceId: locked.deviceId, orgId: locked.orgId, type: type.rawValue, configEpoch: epoch)
        } else if target.locks || DedicatedLock.holds(type, dedicated: dedicated()) {
            if appliedType != type { platform.teardownSteps() }
            store.identity = DeviceModeRules.nextIdentity(locked: nil, read: read, dedicated: dedicated())
            backoff.succeeded()
        } else if appliedType != type {
            platform.teardownSteps()
        }
        platform.apply(target)
        appliedType = type
        profile = target
        await enterLockIfNeeded()
        return event(id: id, type: type, epoch: epoch, suspended: suspended)
    }

    /// Release order is the safety: blank the page, wipe, then forget the identity, then end the lock. A kill
    /// in the middle relaunches locked, reads the same `unpaired` and releases again; it never comes back
    /// unlocked with the old data.
    private func release(wipe: Bool) async {
        platform.teardownSteps()
        if wipe {
            await platform.unloadPage()
            await platform.wipe()
        }
        store.identity = nil
        await lock.end()
        platform.apply(.unmanaged)
        profile = .unmanaged
        appliedType = nil
        credentialWiped = false
        backoff.succeeded()
        if wipe { platform.returnToScan() }
    }

    /// The lock and the identity stay; the page and everything it stored go, and `/scan` loads again.
    private func clearSession() async {
        platform.teardownSteps()
        await platform.unloadPage()
        await platform.wipe()
        platform.returnToScan()
    }

    private func clearForeignSession() async {
        credentialWiped = true
        await clearSession()
    }

    private func isForeign(deviceId: String?, orgId: String?) -> Bool {
        guard let locked = store.identity else { return false }
        if let deviceId, deviceId != locked.deviceId { return true }
        if let orgId, orgId != locked.orgId { return true }
        return false
    }
    private var credentialWiped = false

    /// `start()`'s end of a leftover session. A lock decision waits for it, so the end cannot land under a fresh lock.
    private var ending: Task<Void, Never>?

    private func enterLockIfNeeded() async {
        await ending?.value
        // Also when Guided Access is already on: the OS decides whether that session is ours to end.
        guard lock.state.lock != .asam else { return }
        if profile.locks {
            _ = await lock.request()
            return
        }
        guard store.identity != nil, DedicatedLock.holds(appliedType, dedicated: dedicated()), backoff.allows(at: now()) else { return }
        if await lock.request() { backoff.succeeded() } else { backoff.failed(at: now()) }
    }

    private func event(id: String?, type: DeviceType? = nil, epoch: Int? = nil, suspended: Bool? = nil,
                       ok: Bool = true, code: DeviceModeCode? = nil) -> DeviceModeEvent {
        let state = lock.state
        return DeviceModeEvent(id: id, type: type, configEpoch: epoch, suspended: suspended, lock: state.lock,
                               lockSupport: state.support, ok: ok, code: ok ? nil : code)
    }
}
