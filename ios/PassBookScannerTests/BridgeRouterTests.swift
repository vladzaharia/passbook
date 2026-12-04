import XCTest
@testable import PassBookScanner

@MainActor
final class RecordingEmitter: BridgeEmitter {
    var events: [[String: Any]] = []
    var onEmit: ((String?) -> Void)?
    func emit(_ fields: [String: Any]) {
        events.append(fields)
        onEmit?(fields["event"] as? String)
    }
}

@MainActor
final class RecordingHandler: BridgeHandler {
    let ops: Set<String>
    let features: [String]
    private(set) var handled: [BridgeMessage] = []
    private(set) var hellos = 0
    private(set) var started = 0
    private(set) var loaded = 0
    private(set) var context: BridgeContext?
    var onHello: (() -> Void)?

    init(ops: Set<String> = [], features: [String] = []) {
        self.ops = ops
        self.features = features
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        handled.append(message)
        reply.emit(["event": "handled", "op": message.op])
    }
    func attach(_ context: BridgeContext) { self.context = context }
    func helloReceived(_ message: BridgeMessage) { hellos += 1; onHello?() }
    func pageStarted() { started += 1 }
    func pageLoaded() { loaded += 1 }
}

@MainActor
final class BridgeRouterTests: XCTestCase {
    private func make() -> (BridgeRouter, RecordingEmitter) {
        let emitter = RecordingEmitter()
        return (BridgeRouter(state: BridgeState(), emitter: emitter), emitter)
    }

    private func hello(_ router: BridgeRouter) {
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": ["scanAck"]])
    }

    func testClaimedOpReachesItsHandlerWithTheDecodedMessage() {
        let (router, emitter) = make()
        let claimed = RecordingHandler(ops: ["ping"])
        let other = RecordingHandler(ops: ["pong"])
        router.register(claimed)
        router.register(other)
        hello(router)
        router.receive(raw: #"{"version":2,"op":"ping","id":"a"}"#)
        XCTAssertEqual(claimed.handled.map(\.op), ["ping"])
        XCTAssertEqual(claimed.handled.first?.body["id"] as? String, "a")
        XCTAssertEqual(claimed.handled.first?.wireVersion, 2)
        XCTAssertEqual(claimed.handled.first?.ready, true)
        XCTAssertTrue(other.handled.isEmpty)
        XCTAssertEqual(emitter.events.count, 1)
    }

    func testUnclaimedOpGetsNoReply() {
        let (router, emitter) = make()
        router.register(RecordingHandler(ops: ["ping"]))
        hello(router)
        router.dispatch(["version": 2, "op": "signIn", "id": "x"])
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testMalformedOrMismatchedMessagesAreDropped() {
        let (router, _) = make()
        let handler = RecordingHandler(ops: ["ping"])
        router.register(handler)
        hello(router)
        router.receive(raw: "not json")
        router.dispatch(["op": "ping"])
        router.dispatch(["version": 3, "op": "ping"])
        router.dispatch(["version": 1, "op": "ping"])
        XCTAssertTrue(handler.handled.isEmpty)
    }

    func testHelloIsAppliedBeforeEveryHandlerSeesIt() {
        let (router, _) = make()
        let first = RecordingHandler()
        let second = RecordingHandler()
        router.register(first)
        router.register(second)
        hello(router)
        XCTAssertEqual([first.hellos, second.hellos], [1, 1])
        XCTAssertTrue(router.state.handshake.ready)
        XCTAssertTrue(router.state.handshake.scanAck)
    }

    func testPageStartedResetsTheHandshakeAndNotifiesHandlers() {
        let (router, _) = make()
        let handler = RecordingHandler()
        router.register(handler)
        hello(router)
        router.pageStarted()
        router.pageLoaded()
        XCTAssertFalse(router.state.handshake.ready)
        XCTAssertEqual([handler.started, handler.loaded], [1, 1])
    }

    func testFeaturesFollowRegistrationOrderAndSilentHandlersAddNothing() {
        let (router, _) = make()
        router.register(RecordingHandler(features: ["a"]))
        router.register(RecordingHandler())
        router.register(RecordingHandler(features: ["b", "c"]))
        XCTAssertEqual(router.features, ["a", "b", "c"])
    }

    func testAppFeaturesAreScanAckScanSettleAndNativeSignIn() {
        let emitter = RecordingEmitter()
        let kit = BridgeFactory.make(hardware: ScannerHardware(), state: BridgeState(), context: BridgeContext(emitter: emitter))
        XCTAssertEqual(kit.router.features, ["scanAck", "scanSettle", "nativeSignIn", "crashReports"])
        XCTAssertEqual(kit.router.handlers.count, 15)
    }

    func testRegisteringHandlersAttachesTheContext() {
        let (router, _) = make()
        let handler = RecordingHandler()
        router.register(handler)
        XCTAssertTrue(handler.context === router.context)
    }

    func testResultCarriesTheRequestId() {
        let emitter = RecordingEmitter()
        emitter.result(id: "r1", fields: ["event": "shellResult", "ok": true])
        XCTAssertEqual(emitter.events.first?["id"] as? String, "r1")
        XCTAssertEqual(emitter.events.first?["ok"] as? Bool, true)
    }

    func testWebContentTerminationResetsLikeANavigationByDefaultButPageFailureDoesNot() {
        let (router, _) = make()
        let handler = RecordingHandler()
        router.register(handler)
        hello(router)
        router.pageFailed(NSError(domain: "x", code: 1))
        XCTAssertEqual(handler.started, 0)
        XCTAssertTrue(router.state.handshake.ready)
        router.webContentTerminated()
        XCTAssertEqual(handler.started, 1)
        XCTAssertFalse(router.state.handshake.ready)
    }

    func testTaskBagCancelsItsTasks() {
        let (router, _) = make()
        let handler = RecordingHandler()
        router.register(handler)
        let bag = TaskBag()
        let task = Task<Void, Never> { try? await Task.sleep(for: .seconds(30)) }
        bag.add(task)
        bag.cancelAll()
        XCTAssertTrue(task.isCancelled)
    }

    func testPlaceholdersClaimOnlyCrashReportsAck() {
        let (router, emitter) = make()
        router.registerPlaceholders()
        XCTAssertEqual(router.handlers.count, 6)
        XCTAssertEqual(router.handlers.flatMap(\.ops), ["crashReportsAck"])
        XCTAssertEqual(router.handlers.flatMap(\.features), ["crashReports"])
        hello(router)
        router.dispatch(["version": 2, "op": "signIn", "id": "x"])
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testCapabilityFieldsMerge() {
        let (router, _) = make()
        router.register(CustomerDisplayHandler(isArmed: { false }))
        let display = router.capabilityFields()["customerDisplay"] as? [String: Any]
        XCTAssertEqual(display?["available"] as? Bool, false)
    }
}

@MainActor
final class EmitterSeamTests: XCTestCase {
    func testHandlersEmitThroughTheSeamWithoutAWebView() {
        let emitter = RecordingEmitter()
        let state = BridgeState()
        let hardware = ScannerHardware()
        let scan = ScanHandler(hardware: hardware, state: state, emitter: emitter)
        scan.pause()
        XCTAssertEqual(emitter.events.count, 1)
        XCTAssertEqual(emitter.events.first?["event"] as? String, "cancelled")
    }

    func testStopThroughTheRouterReachesTheScanHandler() {
        let emitter = RecordingEmitter()
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        let scan = ScanHandler(hardware: ScannerHardware(), state: router.state, emitter: emitter)
        router.register(scan)
        router.dispatch(["version": 1, "op": "hello"])
        router.dispatch(["version": 1, "op": "stop"])
        XCTAssertEqual(emitter.events.map { $0["event"] as? String }, ["cancelled"])
    }
}
