import XCTest
@testable import PassBookScanner

@MainActor
final class RecordingEmitter: BridgeEmitter {
    private(set) var events: [[String: Any]] = []
    func emit(_ fields: [String: Any]) { events.append(fields) }
}

@MainActor
final class RecordingHandler: BridgeHandler {
    let ops: Set<String>
    let features: [String]
    private(set) var handled: [BridgeMessage] = []
    private(set) var hellos = 0
    private(set) var started = 0
    private(set) var loaded = 0

    init(ops: Set<String> = [], features: [String] = []) {
        self.ops = ops
        self.features = features
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        handled.append(message)
        reply.emit(["event": "handled", "op": message.op])
    }
    func helloReceived(_ message: BridgeMessage) { hellos += 1 }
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

    func testFirstRegisteredHandlerKeepsAContestedOp() {
        let (router, _) = make()
        let first = RecordingHandler(ops: ["ping"])
        let second = RecordingHandler(ops: ["ping"])
        router.register(first)
        router.register(second)
        hello(router)
        router.dispatch(["version": 2, "op": "ping"])
        XCTAssertEqual([first.handled.count, second.handled.count], [1, 0])
    }

    func testAppFeaturesAreStillScanAckAndScanSettleOnly() {
        let (router, _) = make()
        let hardware = ScannerHardware()
        let scan = ScanHandler(hardware: hardware, state: router.state, emitter: router.emitter)
        router.register(scan)
        router.register(TagReadHandler(hardware: hardware, scan: scan))
        router.register(HapticHandler())
        router.register(CustomerDisplayHandler(isArmed: { false }))
        router.registerPlaceholders()
        XCTAssertEqual(router.features, ["scanAck", "scanSettle"])
        XCTAssertEqual(router.handlers.count, 13)
    }

    func testPlaceholdersClaimNoOpAndAdvertiseNothing() {
        let (router, emitter) = make()
        router.registerPlaceholders()
        XCTAssertEqual(router.handlers.count, 9)
        XCTAssertTrue(router.handlers.allSatisfy { $0.ops.isEmpty && $0.features.isEmpty })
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
