import XCTest
@testable import PassBookScanner

@MainActor
final class TagSessionHandlerTests: XCTestCase {
    private let emitter = RecordingEmitter()
    private let clock = FakeClock()
    private let port = FakePort()
    private var busy = false
    private var available = true
    private var handler: TagSessionHandler!

    override func setUp() async throws {
        let machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port })
        handler = TagSessionHandler(machine: machine, clock: clock, isAvailable: { [unowned self] in available },
                                    isBusy: { [unowned self] in busy })
    }

    private func message(_ op: String, _ body: [String: Any], ready: Bool = true, foreground: Bool = true) -> BridgeMessage {
        BridgeMessage(op: op, version: 2, body: body, ready: ready, wireVersion: 2, inForeground: foreground)
    }

    private func hello(_ features: [String] = ["tagProgram"]) {
        handler.helloReceived(message("hello", ["features": features]))
    }

    private let read: [String: Any] = ["id": "r1", "prompt": "Hold", "timeoutMs": 20_000]

    func testClaimsTheThreeOpsAndAdvertisesTagProgramOnlyWhenNFCReads() {
        XCTAssertEqual(handler.ops, ["tagSession", "apdu", "tagSessionEnd"])
        XCTAssertEqual(handler.features, ["tagProgram"])
        available = false
        XCTAssertEqual(handler.features, [])
    }

    func testIgnoresOpsUntilThePageAsksForTheFeature() {
        handler.handle(message("tagSession", read), reply: emitter)
        hello([])
        handler.handle(message("tagSession", read), reply: emitter)
        XCTAssertTrue(emitter.events.isEmpty)
        XCTAssertEqual(port.began, 0)
    }

    func testStartsASession() {
        hello()
        handler.handle(message("tagSession", read), reply: emitter)
        XCTAssertEqual(port.began, 1)
    }

    func testBusyWhenAnotherReadIsInFlight() {
        hello()
        busy = true
        handler.handle(message("tagSession", read), reply: emitter)
        XCTAssertEqual(emitter.events.first?["event"] as? String, "busy")
        XCTAssertEqual(emitter.events.first?["id"] as? String, "r1")
        XCTAssertEqual(port.began, 0)
    }

    func testSecondSessionIsBusy() {
        hello()
        handler.handle(message("tagSession", read), reply: emitter)
        handler.handle(message("tagSession", read.merging(["id": "r2"]) { $1 }), reply: emitter)
        XCTAssertEqual(emitter.events.first?["event"] as? String, "busy")
        XCTAssertEqual(emitter.events.first?["id"] as? String, "r2")
        XCTAssertEqual(port.began, 1)
    }

    func testProgramWithoutAWindowIsCancelled() {
        hello()
        handler.handle(message("tagSession", read.merging(["intent": "program", "hold": "h"]) { $1 }), reply: emitter)
        handler.handle(message("tagSession", read.merging(["intent": "program", "hold": "h", "expiresAt": clock.nowMs - 1]) { $1 }), reply: emitter)
        XCTAssertEqual(emitter.events.compactMap { $0["event"] as? String }, ["cancelled", "cancelled"])
        XCTAssertEqual(port.began, 0)
    }

    func testBackgroundOrUnavailableIsCancelled() {
        hello()
        handler.handle(message("tagSession", read, foreground: false), reply: emitter)
        available = false
        handler.handle(message("tagSession", read), reply: emitter)
        XCTAssertEqual(emitter.events.compactMap { $0["event"] as? String }, ["cancelled", "cancelled"])
    }

    func testEndOpClosesTheSheetAndPageRestartClearsIt() {
        hello()
        handler.handle(message("tagSession", read), reply: emitter)
        handler.pageStarted()
        XCTAssertEqual(port.invalidated.count, 1)
        handler.handle(message("tagSession", read), reply: emitter)
        XCTAssertEqual(port.began, 1, "the feature is off again until the new page says hello")
    }

    func testMalformedApduListsAreDropped() {
        hello()
        handler.handle(message("tagSession", read), reply: emitter)
        for apdus: Any in [[String](), ["zz"], [String](repeating: "FFCA000000", count: 33), "FFCA000000"] {
            handler.handle(message("apdu", ["id": "a", "session": "s", "apdus": apdus]), reply: emitter)
        }
        XCTAssertTrue(emitter.events.isEmpty)
    }
}
