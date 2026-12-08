import XCTest
@testable import PassBookScanner

@MainActor
final class BrightnessControllerTests: XCTestCase {
    private var rig = BrightnessRig()
    private var screen: FakeScreen { rig.screen }
    private var store: FakeBrightnessStore { rig.store }
    private var controller: BrightnessController { rig.controller }

    override func setUp() async throws { rig = BrightnessRig() }

    private func request(_ level: Double?, _ ramp: Int = 0) -> BrightnessRequest { rig.request(level, ramp) }

    // MARK: parser

    func testParserRejectsNonNumbersNaNFractionalRampAndUnknownKeys() {
        let bad: [[String: Any]] = [
            ["level": "0.5"], ["level": true], ["level": Double.nan], ["level": Double.infinity], [:],
            ["level": 0.5, "rampMs": 1.5], ["level": 0.5, "rampMs": "10"], ["level": 0.5, "rampMs": Double.nan],
            ["level": 0.5, "extra": 1], ["level": [0.5]],
        ]
        for body in bad { XCTAssertEqual(BrightnessRequest.parse(body), .unsupported, "\(body)") }
    }

    func testParserClampsLevelAndRamp() {
        XCTAssertEqual(BrightnessRequest.parse(["level": 0.0]), .request(request(0.05)))
        XCTAssertEqual(BrightnessRequest.parse(["level": 7]), .request(request(1)))
        XCTAssertEqual(BrightnessRequest.parse(["level": -3, "rampMs": 99999]), .request(request(0.05, 5000)))
        XCTAssertEqual(BrightnessRequest.parse(["level": 0.5, "rampMs": -20]), .request(request(0.5, 0)))
        XCTAssertEqual(BrightnessRequest.parse(["level": 0.5, "rampMs": 200.0, "version": 2, "op": "brightness", "id": "a"]),
                       .request(request(0.5, 200)))
        XCTAssertEqual(BrightnessRequest.parse(["level": NSNull()]), .request(request(nil)))
    }

    // MARK: apply

    func testPersistsTheRecordBeforeTheFirstWrite() {
        var seenAtFirstWrite: BrightnessRecord?
        let probe = ProbeScreen(0.6) { [store] in seenAtFirstWrite = seenAtFirstWrite ?? store.record }
        let local = BrightnessController(screen: { probe }, store: store, ticker: rig.ticker, delayer: rig.delayer,
                                         now: { [rig] in rig.clock }, reduceMotion: { false }, allowed: { true })
        XCTAssertEqual(local.apply(request(0.9)), .ok)
        XCTAssertEqual(seenAtFirstWrite?.original, 0.6)
        XCTAssertEqual(store.record, BrightnessRecord(original: 0.6, lastWritten: 0.9))
    }

    func testAnImmediateLevelIsWrittenAtOnce() {
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertFalse(rig.ticker.running)
    }

    func testLatestOpWins() {
        _ = controller.apply(request(1, 1000))
        rig.advance(0.3)
        XCTAssertGreaterThan(screen.level, 0.6)
        _ = controller.apply(request(0.2))
        rig.advance(0.05)
        XCTAssertEqual(screen.level, 0.2)
        rig.advance(1)
        XCTAssertEqual(screen.level, 0.2)
        XCTAssertEqual(store.record?.original, 0.6)
    }

    func testARampIsLinear() {
        _ = controller.apply(request(1, 1000))
        rig.advance(0.25)
        XCTAssertEqual(screen.level, 0.6 + 0.4 * 0.25, accuracy: 1e-9)
        rig.advance(0.25)
        XCTAssertEqual(screen.level, 0.8, accuracy: 1e-9)
        rig.advance(0.6)
        XCTAssertEqual(screen.level, 1)
        XCTAssertFalse(rig.ticker.running)
    }

    func testReduceMotionAppliesTheLevelAtOnce() {
        rig.reduceMotion = true
        _ = controller.apply(request(1, 3000))
        XCTAssertEqual(screen.level, 1)
        XCTAssertFalse(rig.ticker.running)
    }

    func testAWriteInsideTheStepIsDeferredToTheNextTick() {
        _ = controller.apply(request(0.7))
        XCTAssertEqual(screen.level, 0.7)
        rig.clock += 0.01
        _ = controller.apply(request(0.9))
        XCTAssertEqual(screen.level, 0.7)  // under 33 ms since the last write
        XCTAssertTrue(rig.ticker.running)
        rig.advance(0.04)
        XCTAssertEqual(screen.level, 0.9)
    }

    func testNullRampsBackToTheOriginalThenStopsOverriding() {
        _ = controller.apply(request(1))
        _ = controller.apply(request(nil, 1000))
        rig.advance(0.5)
        XCTAssertEqual(screen.level, 0.8, accuracy: 1e-9)
        rig.advance(0.6)
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertNil(store.record)
        XCTAssertNil(controller.record)
        XCTAssertNil(controller.requested)
        screen.level = 0.3  // the user's own change stays
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.3)
    }

    func testNullWithNothingCapturedAnswersOkAndDoesNothing() {
        XCTAssertEqual(controller.apply(request(nil)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
        XCTAssertNil(store.record)
    }

    func testAnExternalScreenIsUnsupported() {
        rig.builtIn = false
        XCTAssertEqual(controller.apply(request(0.9)), .unsupported)
        XCTAssertTrue(screen.writes.isEmpty)
        XCTAssertNil(store.record)
    }

    func testNoWindowYetIsNotARefusal() {
        rig.hasWindow = false
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
        rig.hasWindow = true
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.9)
    }

    /// L7: the router answers NOT_PERMITTED first, so a refusal here is a race; it must not claim success.
    func testAProfileThatRefusesBrightnessAnswersUnsupportedAndWritesNothing() {
        rig.allowed = false
        XCTAssertEqual(controller.apply(request(0.9)), .unsupported)
        XCTAssertTrue(screen.writes.isEmpty)
        XCTAssertNil(controller.requested)
    }

    // MARK: M1 and L1

    func testAnActivationWithNoResignBeforeItKeepsTheUsersOriginal() {
        _ = controller.apply(request(0.9))
        controller.didBecomeActive()
        XCTAssertEqual(store.record?.original, 0.6)
        XCTAssertEqual(controller.record?.original, 0.6)
        controller.restore(forget: true)
        XCTAssertEqual(screen.level, 0.6)
    }

    func testAnOpBeforeTheFirstActivationIsAppliedByIt() {
        let rig = BrightnessRig(active: false)
        _ = rig.controller.apply(rig.request(0.9))
        XCTAssertTrue(rig.screen.writes.isEmpty)
        rig.controller.didBecomeActive()
        XCTAssertEqual(rig.screen.level, 0.9)
        XCTAssertEqual(rig.store.record?.original, 0.6)
        rig.controller.restore(forget: true)
        XCTAssertEqual(rig.screen.level, 0.6)
    }

    func testARequestStoredWithoutAWindowAppliesAsSoonAsTheScreenAttaches() {
        rig.hasWindow = false
        _ = controller.apply(request(0.9))
        controller.screenMayHaveChanged()
        XCTAssertTrue(screen.writes.isEmpty)
        rig.hasWindow = true
        controller.screenMayHaveChanged()  // viewDidLayoutSubviews once the scene is there; no activation needed
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertEqual(store.record?.original, 0.6)
    }

    // MARK: launch

    func testLaunchRestoresOnlyWhileTheScreenStillReadsWhatWeWrote() {
        store.record = BrightnessRecord(original: 0.4, lastWritten: 0.9)
        screen.level = 0.905
        controller.restoreAtLaunch(on: screen)
        XCTAssertEqual(screen.level, 0.4)
        XCTAssertNil(store.record)
    }

    func testLaunchDropsAStaleRecordWithoutWriting() {
        store.record = BrightnessRecord(original: 0.4, lastWritten: 0.9)
        screen.level = 0.7  // the user moved it since
        controller.restoreAtLaunch(on: screen)
        XCTAssertEqual(screen.level, 0.7)
        XCTAssertNil(store.record)
    }
}

@MainActor
final class BuiltInScreenTests: XCTestCase {
    /// N3: the built-in check compares against the provider's screen, not the scene role.
    func testOnlyTheProvidersScreenIsBuiltIn() {
        let panel = UIScreen.main
        XCTAssertTrue(UIKitBrightnessScreen(panel, builtIn: { panel }).isBuiltIn)
        XCTAssertFalse(UIKitBrightnessScreen(panel, builtIn: { NSObject() }).isBuiltIn, "an external display is another object")
        XCTAssertFalse(UIKitBrightnessScreen(panel, builtIn: { nil }).isBuiltIn)
        XCTAssertTrue(UIKitBrightnessScreen.builtIn() === UIScreen.main)
    }
}

@MainActor
final class ProbeScreen: BrightnessScreen {
    var level: Double { didSet { onWrite() } }
    var isBuiltIn = true
    private let onWrite: () -> Void
    init(_ level: Double, onWrite: @escaping () -> Void) { self.level = level; self.onWrite = onWrite }
    var identity: AnyObject { self }
}
