import XCTest
@testable import PassBookScanner

@MainActor
final class FakeScreen: BrightnessScreen {
    var level: Double { didSet { writes.append(level) } }
    var isBuiltIn = true
    private(set) var writes: [Double] = []
    init(_ level: Double) { self.level = level }
    var identity: AnyObject { self }
}

final class FakeBrightnessStore: BrightnessRecordStoring {
    var record: BrightnessRecord?
}

@MainActor
final class FakeTicker: BrightnessTicking {
    private var tick: (@MainActor () -> Void)?
    private(set) var starts = 0
    var running: Bool { tick != nil }
    func start(_ tick: @escaping @MainActor () -> Void) { starts += 1; self.tick = tick }
    func stop() { tick = nil }
    func fire() { tick?() }
}

/// A screen that records every level it is given, so a test can see the ramp.
@MainActor
private final class WritingScreen: BrightnessScreen {
    var level: Double { didSet { writes.append(level) } }
    var isBuiltIn = true
    var writes: [Double] = []
    init(_ level: Double) { self.level = level; writes = [] }
    var identity: AnyObject { self }
}

@MainActor
final class BrightnessControllerTests: XCTestCase {
    private var screen: WritingScreen!
    private var store: FakeBrightnessStore!
    private var ticker: FakeTicker!
    private var clock: TimeInterval = 100
    private var allowed = true
    private var reduceMotion = false
    private var hasWindow = true
    private var controller: BrightnessController!

    override func setUp() async throws {
        screen = WritingScreen(0.6)
        store = FakeBrightnessStore()
        ticker = FakeTicker()
        clock = 100
        allowed = true
        reduceMotion = false
        hasWindow = true
        controller = BrightnessController(screen: { [unowned self] in hasWindow ? screen : nil }, store: store, ticker: ticker,
                                          now: { [unowned self] in clock }, reduceMotion: { [unowned self] in reduceMotion },
                                          allowed: { [unowned self] in allowed })
    }

    private func request(_ level: Double?, _ ramp: Int = 0) -> BrightnessRequest { BrightnessRequest(level: level, rampMs: ramp) }

    private func advance(_ seconds: TimeInterval) { clock += seconds; ticker.fire() }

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
        store.record = nil
        var seenAtFirstWrite: BrightnessRecord?
        let probe = ProbeScreen(0.6) { [unowned self] in seenAtFirstWrite = seenAtFirstWrite ?? store.record }
        let local = BrightnessController(screen: { probe }, store: store, ticker: ticker, now: { [unowned self] in clock },
                                         reduceMotion: { false }, allowed: { true })
        XCTAssertEqual(local.apply(request(0.9)), .ok)
        XCTAssertEqual(seenAtFirstWrite?.original, 0.6)
        XCTAssertEqual(store.record, BrightnessRecord(original: 0.6, lastWritten: 0.9))
    }

    func testAnImmediateLevelIsWrittenAtOnce() {
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertFalse(ticker.running)
    }

    func testLatestOpWins() {
        _ = controller.apply(request(1, 1000))
        advance(0.3)
        let mid = screen.level
        XCTAssertGreaterThan(mid, 0.6)
        _ = controller.apply(request(0.2))
        advance(0.05)
        XCTAssertEqual(screen.level, 0.2)
        advance(1)
        XCTAssertEqual(screen.level, 0.2)
        XCTAssertEqual(store.record?.original, 0.6)
    }

    func testARampIsLinear() {
        _ = controller.apply(request(1, 1000))
        advance(0.25)
        XCTAssertEqual(screen.level, 0.6 + 0.4 * 0.25, accuracy: 1e-9)
        advance(0.25)
        XCTAssertEqual(screen.level, 0.8, accuracy: 1e-9)
        advance(0.6)
        XCTAssertEqual(screen.level, 1)
        XCTAssertFalse(ticker.running)
    }

    func testReduceMotionAppliesTheLevelAtOnce() {
        reduceMotion = true
        _ = controller.apply(request(1, 3000))
        XCTAssertEqual(screen.level, 1)
        XCTAssertFalse(ticker.running)
    }

    func testAWriteInsideTheStepIsDeferredToTheNextTick() {
        _ = controller.apply(request(0.7))
        XCTAssertEqual(screen.level, 0.7)
        clock += 0.01
        _ = controller.apply(request(0.9))
        XCTAssertEqual(screen.level, 0.7)  // under 33 ms since the last write
        XCTAssertTrue(ticker.running)
        advance(0.04)
        XCTAssertEqual(screen.level, 0.9)
    }

    func testNullRampsBackToTheOriginalThenStopsOverriding() {
        _ = controller.apply(request(1))
        _ = controller.apply(request(nil, 1000))
        advance(0.5)
        XCTAssertEqual(screen.level, 0.8, accuracy: 1e-9)
        advance(0.6)
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertNil(store.record)
        XCTAssertNil(controller.record)
        XCTAssertNil(controller.requested)
        // Nothing is overridden any more: the user's own change stays.
        screen.level = 0.3
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.3)
    }

    func testNullWithNothingCapturedAnswersOkAndDoesNothing() {
        XCTAssertEqual(controller.apply(request(nil)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
        XCTAssertNil(store.record)
    }

    func testAnExternalScreenIsUnsupported() {
        screen.isBuiltIn = false
        XCTAssertEqual(controller.apply(request(0.9)), .unsupported)
        XCTAssertTrue(screen.writes.isEmpty)
        XCTAssertNil(store.record)
    }

    func testNoWindowYetIsNotARefusal() {
        hasWindow = false
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
        hasWindow = true
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.9)
    }

    func testAProfileThatRefusesBrightnessWritesNothing() {
        allowed = false
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
    }

    // MARK: background

    func testInTheBackgroundTheRequestIsStoredAndAppliedOnActive() {
        controller.willResignActive()
        XCTAssertEqual(controller.apply(request(0.9)), .ok)
        XCTAssertTrue(screen.writes.isEmpty)
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertEqual(store.record?.original, 0.6)
    }

    func testResignPutsTheOriginalBackAndActiveRecapturesAndReapplies() {
        _ = controller.apply(request(0.9))
        controller.willResignActive()
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertNil(store.record)
        screen.level = 0.4  // the user changed it while away
        clock += 0.05
        controller.didBecomeActive()
        XCTAssertEqual(screen.level, 0.9)
        XCTAssertEqual(store.record?.original, 0.4)
        controller.restore(forget: true)
        XCTAssertEqual(screen.level, 0.4)
    }

    // MARK: cancel points

    func testEveryCancelPointStopsTheRampAndGivesTheOriginalBack() {
        let cancels: [(String, () -> Void)] = [
            ("pageStarted", { self.controller.restore(forget: true) }),
            ("webContentTerminated", { self.controller.restore(forget: true) }),
            ("willResignActive", { self.controller.willResignActive() }),
            ("sceneDisconnected", { self.controller.restore(forget: true) }),
            ("restoreBrightness", { self.controller.restore(forget: true) }),
        ]
        for (name, cancel) in cancels {
            setUpFresh()
            _ = controller.apply(request(1, 2000))
            advance(0.5)
            XCTAssertTrue(ticker.running, name)
            cancel()
            XCTAssertFalse(ticker.running, name)
            XCTAssertEqual(screen.level, 0.6, name)
            XCTAssertNil(store.record, name)
            advance(1)
            XCTAssertEqual(screen.level, 0.6, name)
        }
    }

    func testANewOpCancelsTheRunningRamp() {
        _ = controller.apply(request(1, 2000))
        advance(0.5)
        clock += 0.05
        _ = controller.apply(request(0.3, 0))
        XCTAssertEqual(screen.level, 0.3)
        XCTAssertFalse(ticker.running)
    }

    func testAnOpWithTheProfileTurnedOffMidRampRestores() {
        _ = controller.apply(request(1, 2000))
        advance(0.5)
        allowed = false
        advance(0.1)
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertNil(store.record)
        XCTAssertFalse(ticker.running)
    }

    private func setUpFresh() {
        screen = WritingScreen(0.6)
        store = FakeBrightnessStore()
        ticker = FakeTicker()
        controller = BrightnessController(screen: { [unowned self] in screen }, store: store, ticker: ticker,
                                          now: { [unowned self] in clock }, reduceMotion: { false }, allowed: { true })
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

    // MARK: screen change

    func testAScreenChangeRestoresTheOldScreenAndReappliesOnTheNew() {
        let first = WritingScreen(0.6), second = WritingScreen(0.3)
        var current: WritingScreen = first
        let local = BrightnessController(screen: { current }, store: store, ticker: ticker, now: { [unowned self] in clock },
                                         reduceMotion: { false }, allowed: { true })
        _ = local.apply(request(1))
        XCTAssertEqual(first.level, 1)
        current = second
        clock += 0.05
        local.screenMayHaveChanged()
        XCTAssertEqual(first.level, 0.6)
        XCTAssertEqual(second.level, 1)
        XCTAssertEqual(store.record?.original, 0.3)
    }
}

@MainActor
private final class ProbeScreen: BrightnessScreen {
    var level: Double { didSet { onWrite() } }
    var isBuiltIn = true
    private let onWrite: () -> Void
    init(_ level: Double, onWrite: @escaping () -> Void) { self.level = level; self.onWrite = onWrite }
    var identity: AnyObject { self }
}

/// The handler as the router sees it: ids echoed, `shellResult` only, advertised on page-owned types only.
@MainActor
final class BrightnessHandlerTests: XCTestCase {
    private func harness(_ type: DeviceType) -> (BridgeRouter, RecordingEmitter, FakeScreen) {
        let emitter = RecordingEmitter()
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        let screen = FakeScreen(0.6)
        let allowed: () -> Bool = { DeviceModeProfile.profile(for: type).allows(op: "brightness", body: [:]) }
        let controller = BrightnessController(screen: { screen }, store: FakeBrightnessStore(), ticker: FakeTicker(), now: { 1 },
                                              reduceMotion: { false }, allowed: allowed)
        router.register(BrightnessHandler(controller: controller, allowed: allowed))
        router.profile = { DeviceModeProfile.profile(for: type) }
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": []])
        emitter.events.removeAll()
        return (router, emitter, screen)
    }

    func testOnlyPageOwnedTypesAdvertiseBrightness() {
        for type in DeviceType.allCases {
            let (router, _, _) = harness(type)
            XCTAssertEqual(router.features.contains("brightness"), ContractOps.pageBrightnessTypes.contains(type.rawValue), "\(type)")
            XCTAssertFalse(router.features.contains("shell"), "\(type)")
        }
        XCTAssertEqual(Set(ContractOps.pageBrightnessTypes), ["customer", "monitor", "kiosk"])
    }

    func testPageOwnedTypesMatchTheProfileTable() {
        let owned = DeviceType.allCases.filter { DeviceModeProfile.profile(for: $0).allows(op: "brightness", body: [:]) }
        XCTAssertEqual(Set(owned.map(\.rawValue)), Set(ContractOps.pageBrightnessTypes))
    }

    func testTheReplyIsAShellResultThatEchoesTheOpId() throws {
        let (router, emitter, screen) = harness(.kiosk)
        router.dispatch(["version": 2, "op": "brightness", "id": "b-1", "level": 0.9])
        let reply = try XCTUnwrap(emitter.events.first)
        XCTAssertEqual(emitter.events.count, 1)
        XCTAssertEqual(reply["event"] as? String, "shellResult")
        XCTAssertEqual(reply["id"] as? String, "b-1")
        XCTAssertEqual(reply["ok"] as? Bool, true)
        XCTAssertNil(reply["code"])
        XCTAssertEqual(screen.level, 0.9)
    }

    func testABadRequestAnswersUnsupportedWithTheSameId() throws {
        let (router, emitter, screen) = harness(.monitor)
        router.dispatch(["version": 2, "op": "brightness", "id": "b-2", "level": "bright"])
        router.dispatch(["version": 2, "op": "brightness", "id": "b-3", "level": 0.5, "rampMs": 0.5])
        router.dispatch(["version": 2, "op": "brightness", "id": "b-4", "level": 0.5, "colour": "red"])
        XCTAssertEqual(emitter.events.compactMap { $0["id"] as? String }, ["b-2", "b-3", "b-4"])
        for reply in emitter.events {
            XCTAssertEqual(reply["event"] as? String, "shellResult")
            XCTAssertEqual(reply["ok"] as? Bool, false)
            XCTAssertEqual(reply["code"] as? String, "UNSUPPORTED")
        }
        XCTAssertTrue(screen.writes.isEmpty)
    }

    func testAnOpWithoutAUsableIdIsDropped() {
        let (router, emitter, screen) = harness(.kiosk)
        router.dispatch(["version": 2, "op": "brightness", "level": 0.9])
        router.dispatch(["version": 2, "op": "brightness", "id": "", "level": 0.9])
        router.dispatch(["version": 2, "op": "brightness", "id": String(repeating: "x", count: 101), "level": 0.9])
        XCTAssertTrue(emitter.events.isEmpty)
        XCTAssertTrue(screen.writes.isEmpty)
    }

    func testStaffAndUnmanagedTypesAnswerNotPermittedFromTheRouter() {
        for type in [DeviceType.scanner, .operator] {
            let (router, emitter, screen) = harness(type)
            router.dispatch(["version": 2, "op": "brightness", "id": "p", "level": 0.9])
            XCTAssertEqual(emitter.events.count, 1, "\(type)")
            XCTAssertEqual(emitter.events.first?["code"] as? String, "NOT_PERMITTED", "\(type)")
            XCTAssertEqual(emitter.events.first?["id"] as? String, "p", "\(type)")
            XCTAssertTrue(screen.writes.isEmpty, "\(type)")
        }
    }

    func testOnlyTheScanPageAtTheAppOriginIsTrusted() {
        for url in ["https://example.com/scan", "https://passbook.mobile/admin"] {
            XCTAssertFalse(NavigationPolicy.trustsPage(URL(string: url), name: "brightness", debugOrigin: nil), url)
        }
        XCTAssertTrue(NavigationPolicy.trustsPage(URL(string: "https://passbook.mobile/scan"), name: "brightness", debugOrigin: nil))
        XCTAssertFalse(NavigationPolicy.anyPageNames.contains("brightness"))
    }

    func testAHelloBeforeThePageStartedLeavesNoOverrideOnTheNewDocument() throws {
        let (router, emitter, screen) = harness(.kiosk)
        router.dispatch(["version": 2, "op": "brightness", "id": "h", "level": 1.0])
        XCTAssertEqual(screen.level, 1)
        router.handlers.forEach { $0.pageStarted() }
        XCTAssertEqual(screen.level, 0.6)
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": []])
        router.handlers.forEach { $0.didBecomeActive() }
        XCTAssertEqual(screen.level, 0.6, "the old request must not come back")
        XCTAssertEqual(emitter.events.filter { $0["id"] as? String == "h" }.count, 1)
    }

    func testAnOpWhileNotInTheForegroundAnswersOkAndAppliesOnActive() throws {
        let (router, emitter, screen) = harness(.kiosk)
        router.state.inForeground = { false }
        router.dispatch(["version": 2, "op": "brightness", "id": "bg", "level": 0.9])
        XCTAssertEqual(emitter.events.first?["ok"] as? Bool, true)
        XCTAssertEqual(emitter.events.first?["id"] as? String, "bg")
        XCTAssertTrue(screen.writes.isEmpty)
        router.state.inForeground = { true }
        router.handlers.forEach { $0.didBecomeActive() }
        XCTAssertEqual(screen.level, 0.9)
    }

    func testAPageThatIsNotScanGetsNoReplyAtAll() {
        let (router, emitter, screen) = harness(.kiosk)
        for url in ["https://passbook.mobile/admin", "https://example.com/scan"] {
            router.trustsPage = { NavigationPolicy.trustsPage(URL(string: url), name: $0, debugOrigin: nil) }
            router.dispatch(["version": 2, "op": "brightness", "id": "x", "level": 0.9])
        }
        XCTAssertTrue(emitter.events.isEmpty)
        XCTAssertTrue(screen.writes.isEmpty)
    }
}
