import XCTest
@testable import PassBookScanner

private final class Store: DeviceModeStoring {
    var identity: LockedIdentity?
    init(_ identity: LockedIdentity? = nil) { self.identity = identity }
}

@MainActor
private final class Reader: ModeReading {
    var next: ModeRead
    init(_ next: ModeRead) { self.next = next }
    func read() async -> ModeRead { next }
}

@MainActor
private final class OSLock: DeviceLocking {
    var current: (lock: DeviceModeLock, support: DeviceModeLockSupport) = (.none, .manual)
    var accepts = true
    private(set) var requests = 0
    private(set) var ends = 0
    var state: (lock: DeviceModeLock, support: DeviceModeLockSupport) { current }
    func request() async -> Bool {
        requests += 1
        if accepts { current = (.asam, .auto) }
        return accepts
    }
    func end() async { ends += 1; current = (.none, .manual) }
}

@MainActor
private final class Platform: DeviceModePlatform {
    var wipes = 0
    func apply(_ profile: DeviceModeProfile) {}
    func teardownSteps() {}
    func unloadPage() async {}
    func wipe() async { wipes += 1 }
    func returnToScan() {}
    func send(_ event: DeviceModeEvent) {}
    func sendLockChanged(lock: DeviceModeLock, support: DeviceModeLockSupport) {}
}

private func read(_ type: DeviceType) -> ModeRead {
    .type(deviceId: "dev-1", orgId: "org-1", type: type, configEpoch: 1, suspended: false)
}

final class DedicatedPolicyTests: XCTestCase {
    func testOnlyDedicatedScannersAndOperatorsHold() {
        XCTAssertTrue(DedicatedLock.holds(.scanner, dedicated: true))
        XCTAssertTrue(DedicatedLock.holds(.operator, dedicated: true))
        XCTAssertFalse(DedicatedLock.holds(.scanner, dedicated: false))
        XCTAssertFalse(DedicatedLock.holds(.kiosk, dedicated: true))
        XCTAssertFalse(DedicatedLock.holds(nil, dedicated: true))
    }

    func testBackoffDoublesAndResets() {
        var b = LockRequestBackoff(base: 30, cap: 100)
        let t = Date(timeIntervalSince1970: 1000)
        XCTAssertTrue(b.allows(at: t))
        b.failed(at: t)
        XCTAssertFalse(b.allows(at: t.addingTimeInterval(29)))
        XCTAssertTrue(b.allows(at: t.addingTimeInterval(30)))
        b.failed(at: t)
        XCTAssertFalse(b.allows(at: t.addingTimeInterval(59)))
        b.failed(at: t)
        b.failed(at: t)
        XCTAssertFalse(b.allows(at: t.addingTimeInterval(99)))
        XCTAssertTrue(b.allows(at: t.addingTimeInterval(100)))
        b.succeeded()
        XCTAssertTrue(b.allows(at: t))
    }

    func testRulesKeepADedicatedScannerAndReleaseOtherwise() {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "scanner", configEpoch: 1)
        XCTAssertFalse(DeviceModeRules.releasesLock(read(.scanner), locked: id, dedicated: true))
        XCTAssertTrue(DeviceModeRules.releasesLock(read(.scanner), locked: id, dedicated: false))
        XCTAssertNotNil(DeviceModeRules.nextIdentity(locked: nil, read: read(.operator), dedicated: true))
        XCTAssertNil(DeviceModeRules.nextIdentity(locked: nil, read: read(.operator), dedicated: false))
    }
}

@MainActor
final class DedicatedControllerTests: XCTestCase {
    private var clock = Date(timeIntervalSince1970: 5000)
    /// The controller holds its platform unowned.
    private var keep: Platform?

    private func make(_ identity: LockedIdentity? = nil, read next: ModeRead, dedicated: Bool = true)
        -> (DeviceModeController, Store, Reader, OSLock, Platform) {
        let store = Store(identity), reader = Reader(next), lock = OSLock(), platform = Platform()
        keep = platform
        let controller = DeviceModeController(store: store, reader: reader, lock: lock, platform: platform,
                                              dedicated: { dedicated }, now: { self.clock })
        return (controller, store, reader, lock, platform)
    }

    func testADedicatedScannerLocksAfterTheReadAndStoresTheIdentity() async {
        let (c, store, _, lock, _) = make(read: read(.scanner))
        await c.refresh()
        XCTAssertEqual(lock.requests, 1)
        XCTAssertEqual(lock.state.lock, .asam)
        XCTAssertEqual(store.identity?.type, "scanner")
    }

    func testANonDedicatedScannerNeverLocks() async {
        let (c, store, _, lock, _) = make(read: read(.scanner), dedicated: false)
        await c.refresh()
        XCTAssertEqual(lock.requests, 0)
        XCTAssertNil(store.identity)
    }

    func testAnUnmanagedDeviceReportsNoneAndRetriesOnlyAfterTheBackoff() async {
        let (c, _, _, lock, _) = make(read: read(.operator))
        lock.accepts = false
        await c.refresh()
        await c.lockChanged()
        await c.foreground()
        await c.foreground()
        XCTAssertEqual(lock.requests, 1, "no loop inside the backoff")
        XCTAssertEqual(c.lockState.lock, .none)
        clock = clock.addingTimeInterval(31)
        await c.foreground()
        XCTAssertEqual(lock.requests, 2)
        clock = clock.addingTimeInterval(61)
        lock.accepts = true
        await c.foreground()
        XCTAssertEqual(c.lockState.lock, .asam)
    }

    func testForegroundAsksAgainWhenTheSessionWasDropped() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "scanner", configEpoch: 1)
        let (c, _, _, lock, _) = make(id, read: .failed(.readFailed))
        await c.foreground()
        XCTAssertEqual(lock.requests, 1)
        XCTAssertEqual(lock.state.lock, .asam)
    }

    func testUnpairReleasesAndWipes() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "scanner", configEpoch: 1)
        let (c, store, _, lock, platform) = make(id, read: .unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-1"))
        lock.current = (.asam, .auto)
        await c.refresh()
        XCTAssertNil(store.identity)
        XCTAssertEqual(lock.ends, 1)
        XCTAssertGreaterThan(platform.wipes, 0)
    }

    func testALostCredentialReleasesADedicatedDevice() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "operator", configEpoch: 1)
        let (c, store, _, lock, platform) = make(id, read: .failed(.noCredential))
        lock.current = (.asam, .auto)
        await c.refresh()
        XCTAssertNil(store.identity)
        XCTAssertEqual(lock.ends, 1)
        XCTAssertGreaterThan(platform.wipes, 0)
    }

    func testAKioskKeepsItsLockOnALostCredential() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "kiosk", configEpoch: 1)
        let (c, store, _, lock, _) = make(id, read: .failed(.noCredential))
        lock.current = (.asam, .auto)
        await c.refresh()
        XCTAssertNotNil(store.identity)
        XCTAssertEqual(lock.ends, 0)
    }

    func testSwitchingAwayFromScannerToACustomerScreenKeepsTheLock() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "scanner", configEpoch: 1)
        let (c, store, _, lock, _) = make(id, read: read(.kiosk))
        lock.current = (.asam, .auto)
        await c.refresh()
        XCTAssertEqual(store.identity?.type, "kiosk")
        XCTAssertEqual(lock.ends, 0)
    }

    func testSwitchingAKioskToScannerOnADedicatedDeviceKeepsTheLock() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "kiosk", configEpoch: 1)
        let (c, store, _, lock, _) = make(id, read: read(.scanner))
        lock.current = (.asam, .auto)
        await c.refresh()
        XCTAssertNotNil(store.identity)
        XCTAssertEqual(lock.ends, 0)
    }

    func testClearingDedicatedReleasesAScannerWithoutAWipe() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "scanner", configEpoch: 1)
        let (c, store, _, lock, platform) = make(id, read: read(.scanner), dedicated: false)
        lock.current = (.asam, .auto)
        await c.refresh()
        XCTAssertNil(store.identity)
        XCTAssertEqual(lock.ends, 1)
        XCTAssertEqual(platform.wipes, 0)
    }

    func testADedicatedOperatorLocksAtTheController() async {
        let (c, store, _, lock, _) = make(read: read(.operator))
        await c.refresh()
        XCTAssertEqual(lock.state.lock, .asam)
        XCTAssertEqual(store.identity?.type, "operator")
    }

    func testBackoffResetsAcrossReleaseAndRePair() async {
        let (c, store, reader, lock, _) = make(read: read(.scanner))
        lock.accepts = false
        await c.refresh()
        XCTAssertEqual(lock.requests, 1)
        reader.next = .unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-1")
        await c.refresh()
        XCTAssertNil(store.identity)
        lock.accepts = true
        reader.next = read(.scanner)
        await c.refresh()
        XCTAssertEqual(lock.requests, 2, "a re-pair asks at once, not after the old backoff")
        XCTAssertEqual(lock.state.lock, .asam)
    }

    func testALostCredentialStillReleasesAfterAForeignSessionWasWiped() async {
        let id = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "operator", configEpoch: 1)
        let (c, store, reader, lock, _) = make(id, read: .unauthorized(reason: .removed, deviceId: "other", orgId: "org-9"))
        lock.current = (.asam, .auto)
        await c.refresh()
        reader.next = .failed(.noCredential)
        await c.refresh()
        XCTAssertNil(store.identity)
        XCTAssertEqual(lock.ends, 1)
    }

    func testLockChangedWhileTheOSLagsKeepsTheFlag() async {
        final class OS: @unchecked Sendable { var on = false }
        let os = OS()
        let suite = "mobile.passbook.tests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let real = GuidedAccessLock(defaults: defaults, isOn: { os.on }, session: { _, done in done(true) })
        let store = Store(), reader = Reader(read(.scanner)), platform = Platform()
        keep = platform
        let c = DeviceModeController(store: store, reader: reader, lock: real, platform: platform,
                                     dedicated: { true }, now: { self.clock })
        await c.refresh()  // accepted; the OS still reports off
        await c.lockChanged()
        XCTAssertTrue(defaults.bool(forKey: "mobile.passbook.deviceMode.asamEntered"))
        os.on = true
        await c.lockChanged()
        XCTAssertEqual(c.lockState.lock, .asam)
    }
}
