import XCTest
@testable import PassBookScanner

/// The handler as the router sees it: ids echoed, `shellResult` only, advertised on page-owned types only.
@MainActor
final class BrightnessHandlerTests: XCTestCase {
    private let delayer = FakeDelayer()

    private func harness(_ type: DeviceType) -> (BridgeRouter, RecordingEmitter, FakeScreen) {
        let emitter = RecordingEmitter()
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        let screen = FakeScreen(0.6)
        let allowed: () -> Bool = { DeviceModeProfile.profile(for: type).allows(op: "brightness", body: [:]) }
        let controller = BrightnessController(screen: { screen }, store: FakeBrightnessStore(), ticker: FakeTicker(),
                                              delayer: delayer, now: { 1 }, reduceMotion: { false }, allowed: allowed)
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

    /// The background task is about to expire: the pending restore runs before the task ends.
    func testAnExpiringBackgroundTaskRunsThePendingRestoreFirst() {
        let delayer = TimerBrightnessDelayer()
        var ran = 0
        delayer.after(60) { ran += 1 }
        delayer.expire()
        XCTAssertEqual(ran, 1)
        delayer.expire()
        XCTAssertEqual(ran, 1, "the work runs once")
    }
}
