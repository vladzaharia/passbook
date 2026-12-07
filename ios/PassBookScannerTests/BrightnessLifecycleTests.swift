import XCTest
@testable import PassBookScanner

/// Resign, screen moves, persistence and every cancel point, the last through the handler's own hooks.
@MainActor
final class BrightnessLifecycleTests: XCTestCase {
    private var rig = BrightnessRig()
    private var screen: FakeScreen { rig.screen }
    private var store: FakeBrightnessStore { rig.store }
    private var controller: BrightnessController { rig.controller }

    override func setUp() async throws { rig = BrightnessRig() }

    private func request(_ level: Double?, _ ramp: Int = 0) -> BrightnessRequest { rig.request(level, ramp) }

    // MARK: background

    func testInTheBackgroundTheRequestIsStoredAndAppliedOnActive() {
        controller.willResignActive()
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertEqual(store.record?.original, 0.6)
    }

    func testResignPutsTheOriginalBackAfterTheDebounceAndActiveRecapturesAndReapplies() {
        _ = controller.apply(request(0.9))
        controller.willResignActive()
        XCTAssertEqual(rig.delayer.lastDelay, 0.3)
        XCTAssertEqual(screen.level, 0.9, "nothing moves inside the debounce")
        rig.delayer.fire()
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertNil(store.record)
        screen.level = 0.4  // the user changed it while away
        rig.clock += 0.05
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertEqual(store.record?.original, 0.4)
        controller.restore(forget: true)
        XCTAssertEqual(screen.level, 0.4)
    }

    /// L9: Control Center or a Guided Access prompt flashes the app inactive; the screen must not jump.
    func testAResignThatEndsInsideTheDebounceCausesNoWrite() {
        _ = controller.apply(request(0.9))
        let writes = screen.writes.count
        controller.willResignActive()
        rig.clock += 0.1
        controller.didBecomeActive()
        XCTAssertFalse(rig.delayer.pending)
        rig.delayer.fire()
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertEqual(store.record?.original, 0.6)
        XCTAssertEqual(screen.writes.count, writes, "the screen was not touched")
    }

    func testAResignStopsTheRampAtOnceButRestoresOnlyAfterTheDebounce() {
        _ = controller.apply(request(1, 2000))
        rig.advance(0.5)
        let mid = screen.level
        controller.willResignActive()
        XCTAssertFalse(rig.ticker.running)
        XCTAssertEqual(screen.level, mid)
        rig.delayer.fire()
        XCTAssertEqual(screen.level, 0.6)
    }

    // MARK: cancel points through the handler

    private func handler() -> BrightnessHandler { BrightnessHandler(controller: controller, allowed: { [rig] in rig.allowed }) }

    func testEveryHandlerCancelPointStopsTheRampAndGivesTheOriginalBack() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first, "needs the app-hosted test scene")
        let cancels: [(String, (BrightnessHandler) -> Void)] = [
            ("pageStarted", { $0.pageStarted() }),
            ("webContentTerminated", { $0.webContentTerminated() }),
            ("willResignActive", { $0.willResignActive(); self.rig.delayer.fire() }),
            ("sceneDisconnected", { $0.sceneDisconnected(scene) }),
            ("teardown", { $0.teardown() }),
            ("restore", { $0.restore() }),
        ]
        for (name, cancel) in cancels {
            rig = BrightnessRig()
            let page = handler()
            _ = controller.apply(request(1, 2000))
            rig.advance(0.5)
            XCTAssertTrue(rig.ticker.running, name)
            cancel(page)
            XCTAssertFalse(rig.ticker.running, name)
            XCTAssertEqual(rig.screen.level, 0.6, name)
            XCTAssertNil(rig.store.record, name)
            rig.advance(1)
            XCTAssertEqual(rig.screen.level, 0.6, name)
        }
    }

    func testANewOpCancelsTheRunningRamp() {
        _ = controller.apply(request(1, 2000))
        rig.advance(0.5)
        rig.clock += 0.05
        _ = controller.apply(request(0.3, 0))
        XCTAssertEqual(screen.level, 0.3)
        XCTAssertFalse(rig.ticker.running)
    }

    func testTheProfileTurnedOffMidRampRestores() {
        _ = controller.apply(request(1, 2000))
        rig.advance(0.5)
        rig.allowed = false
        rig.advance(0.1)
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertNil(store.record)
        XCTAssertFalse(rig.ticker.running)
    }

    // MARK: screen change

    func testAScreenChangeRestoresTheOldScreenAndReappliesOnTheNew() {
        let first = FakeScreen(0.6), second = FakeScreen(0.3)
        var current = first
        let local = BrightnessController(screen: { current }, store: store, ticker: rig.ticker, delayer: rig.delayer,
                                         now: { [rig] in rig.clock }, reduceMotion: { false }, allowed: { true })
        _ = local.apply(request(1))
        XCTAssertEqual(first.level, 1)
        current = second
        rig.clock += 0.05
        local.screenMayHaveChanged()
        XCTAssertEqual(first.level, 0.6)
        XCTAssertEqual(second.level, 1)
        XCTAssertEqual(store.record?.original, 0.3)
    }

    /// L2: an external screen is not transient. The old screen is restored and the next op is refused.
    func testMovingToAnExternalScreenRestoresTheOldOneAndTheNextOpIsUnsupported() {
        let first = FakeScreen(0.6), external = FakeScreen(0.8)
        external.isBuiltIn = false
        var current = first
        let local = BrightnessController(screen: { current }, store: store, ticker: rig.ticker, delayer: rig.delayer,
                                         now: { [rig] in rig.clock }, reduceMotion: { false }, allowed: { true })
        _ = local.apply(request(1))
        current = external
        local.screenMayHaveChanged()
        XCTAssertEqual(first.level, 0.6)
        XCTAssertTrue(external.writes.isEmpty)
        XCTAssertNil(store.record)
        XCTAssertEqual(local.apply(request(0.5)), .unsupported)
        XCTAssertTrue(external.writes.isEmpty)
    }

    // MARK: persistence

    /// L5: a 30 Hz ramp saves the record a few times, not once per step.
    func testALongRampPersistsTheRecordAboutOncePerSecondAndOnceAtTheEnd() {
        _ = controller.apply(request(1, 5000))
        let atStart = store.saves
        for _ in 0..<150 { rig.advance(1.0 / 30) }  // five seconds of ticks
        rig.advance(0.1)
        XCTAssertEqual(screen.level, 1)
        XCTAssertLessThanOrEqual(store.saves - atStart, 7)
        XCTAssertEqual(store.record, BrightnessRecord(original: 0.6, lastWritten: 1))
        XCTAssertGreaterThan(screen.writes.count, 100)
    }
}
