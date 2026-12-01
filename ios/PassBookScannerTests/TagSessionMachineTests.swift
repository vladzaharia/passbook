import XCTest
@testable import PassBookScanner

@MainActor
final class FakeTimer: TagSessionTimer {
    let ms: Int
    let action: @MainActor () -> Void
    var cancelled = false
    init(ms: Int, action: @escaping @MainActor () -> Void) { self.ms = ms; self.action = action }
    func cancel() { cancelled = true }
    func fire() { if !cancelled { action() } }
}

@MainActor
final class FakeClock: TagSessionClock {
    var nowMs = 1_000_000
    var timers: [FakeTimer] = []
    func after(ms: Int, _ action: @escaping @MainActor () -> Void) -> TagSessionTimer {
        let timer = FakeTimer(ms: ms, action: action)
        timers.append(timer)
        return timer
    }
}

@MainActor
final class FakePort: TagSessionPort {
    var began = 0
    var restarted = 0
    var invalidated: [String?] = []
    func begin() { began += 1 }
    func restartPolling() { restarted += 1 }
    func invalidate(message: String?) { invalidated.append(message) }
}

@MainActor
final class FakeTag: HeldTag {
    var read = TagReadResult(uid: "04010203040506", uidRandom: false, tech: "isodep", ndef: nil)
    var answers: [String: [UInt8]] = [:]
    var fails = false
    private(set) var sent: [String] = []

    func transceive(_ apdu: [UInt8]) async throws -> [UInt8] {
        struct Gone: Error {}
        sent.append(ApduAllowList.hex(apdu))
        if fails { throw Gone() }
        return answers[ApduAllowList.hex(apdu)] ?? [0x90, 0x00]
    }
}

@MainActor
final class TagSessionMachineTests: XCTestCase {
    private var emitter = RecordingEmitter()
    private var clock = FakeClock()
    private var port = FakePort()
    private var tag = FakeTag()
    private var active: [Bool] = []
    private var machine: TagSessionMachine!

    override func setUp() async throws {
        emitter = RecordingEmitter()
        clock = FakeClock()
        port = FakePort()
        tag = FakeTag()
        active = []
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port },
                                    newSessionId: { "S1" }, onActiveChange: { [unowned self] in active.append($0) })
    }

    private func request(_ intent: ReaderIntent = .read, expiresIn: Int? = nil) -> TagSessionRequest {
        TagSessionRequest(id: "r1", prompt: "Hold tag", timeoutMs: 20_000, intent: intent,
                          hold: intent == .read ? nil : "h1", expiresAt: expiresIn.map { clock.nowMs + $0 })
    }

    private func settle() async { for _ in 0..<30 { await Task.yield() } }

    private func events(_ name: String) -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == name } }

    private func open(_ intent: ReaderIntent = .read, expiresIn: Int? = nil) {
        XCTAssertEqual(machine.start(request(intent, expiresIn: expiresIn)), .started)
        machine.portDetected(tag)
    }

    func testStartBeginsTheSheetAndMarksTheSessionActive() {
        XCTAssertEqual(machine.start(request()), .started)
        XCTAssertEqual(port.began, 1)
        XCTAssertEqual(active, [true])
        XCTAssertTrue(machine.isActive)
    }

    func testTagFoundEmitsTheSessionAndTheWidenedRead() {
        open()
        let event = events("tagSession")[0]
        XCTAssertEqual(event["id"] as? String, "r1")
        XCTAssertEqual(event["session"] as? String, "S1")
        let wire = event["tag"] as? [String: Any]
        XCTAssertEqual(wire?["uid"] as? String, "04010203040506")
        XCTAssertEqual(wire?["source"] as? String, "native")
    }

    func testSecondSessionIsRefusedWhileOneIsOpen() {
        open()
        XCTAssertEqual(machine.start(request()), .busy)
        XCTAssertEqual(port.began, 1)
    }

    func testNoPortMeansUnavailable() {
        let none = TagSessionMachine(emitter: emitter, clock: clock, makePort: { _, _ in nil })
        XCTAssertEqual(none.start(request()), .unavailable)
        XCTAssertFalse(none.isActive)
    }

    func testRelayAnswersInOrderAndStopsAtAFailingStatusWord() async {
        open()
        tag.answers["FFCA000000"] = [0x04, 0xAA, 0x6A, 0x82]
        machine.relay(id: "a1", session: "S1", apdus: ["FFCA000000", "FFCA010000"])
        await settle()
        let event = events("apdu")[0]
        XCTAssertEqual(event["responses"] as? [String], ["04AA6A82"])
        XCTAssertNil(event["refused"])
        XCTAssertEqual(tag.sent, ["FFCA000000"])
    }

    func testRelayContinuesWhileStatusIsOk() async {
        open()
        machine.relay(id: "a1", session: "S1", apdus: ["FFCA000000", "FFCA010000"])
        await settle()
        XCTAssertEqual(events("apdu")[0]["responses"] as? [String], ["9000", "9000"])
    }

    func testRefusedApduNeverReachesTheTagAndEndsTheList() async {
        open(.read)
        machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
        await settle()
        let event = events("apdu")[0]
        XCTAssertEqual(event["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(event["responses"] as? [String], [])
        XCTAssertTrue(tag.sent.isEmpty)
    }

    func testProgramIntentRelaysANativeCommand() async {
        open(.program, expiresIn: 60_000)
        machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
        await settle()
        XCTAssertEqual(tag.sent, ["9071000000"])
        XCTAssertNil(events("apdu")[0]["refused"])
    }

    func testRelayForAnotherSessionIsIgnored() async {
        open()
        machine.relay(id: "a1", session: "other", apdus: ["FFCA000000"])
        await settle()
        XCTAssertTrue(events("apdu").isEmpty)
    }

    func testConcurrentRelayIsRefused() async {
        open()
        machine.relay(id: "a1", session: "S1", apdus: ["FFCA000000"])
        machine.relay(id: "a2", session: "S1", apdus: ["FFCA000000"])
        await settle()
        let apdus = events("apdu")
        XCTAssertEqual(apdus.first?["id"] as? String, "a2")
        XCTAssertEqual(apdus.first?["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(apdus.last?["id"] as? String, "a1")
    }

    func testTransceiveFailureIsATagLost() async {
        open()
        tag.fails = true
        machine.relay(id: "a1", session: "S1", apdus: ["FFCA000000"])
        await settle()
        XCTAssertEqual(events("tagLost")[0]["session"] as? String, "S1")
        XCTAssertEqual(port.invalidated.count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testEndClosesTheSheetAndFreesTheSlot() {
        open()
        machine.end(session: "wrong", message: nil)
        XCTAssertTrue(machine.isActive)
        machine.end(session: "S1", message: "Done.")
        XCTAssertEqual(port.invalidated, ["Done."])
        XCTAssertFalse(machine.isActive)
        XCTAssertEqual(active, [true, false])
        XCTAssertEqual(machine.start(request()), .started)
    }

    func testCancelledSheetBeforeATagIsReportedCancelled() {
        XCTAssertEqual(machine.start(request()), .started)
        machine.portEnded()
        XCTAssertEqual(events("cancelled").count, 1)
        XCTAssertFalse(machine.isActive)
        XCTAssertTrue(port.invalidated.isEmpty)
    }

    func testSheetTimeoutBeforeATagIsCancelled() {
        XCTAssertEqual(machine.start(request()), .started)
        XCTAssertEqual(clock.timers[0].ms, 20_000)
        clock.timers[0].fire()
        XCTAssertEqual(events("cancelled").count, 1)
        XCTAssertEqual(port.invalidated, ["Timed out."])
        XCTAssertFalse(machine.isActive)
    }

    func testSheetEndingAfterATagIsATagLost() {
        open()
        machine.portEnded()
        XCTAssertEqual(events("tagLost")[0]["session"] as? String, "S1")
    }

    func testHoldTimerBoundsAProgramSessionWithItsOwnClock() {
        open(.program, expiresIn: 60_000)
        XCTAssertEqual(clock.timers.count, 2)
        XCTAssertEqual(clock.timers[1].ms, 60_000)
        XCTAssertTrue(clock.timers[0].cancelled, "the sheet timeout no longer applies once the tag is held")
        clock.timers[1].fire()
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(port.invalidated, ["Timed out."])
        XCTAssertFalse(machine.isActive)
    }

    func testHoldExpiryBeforeATagIsCancelled() {
        XCTAssertEqual(machine.start(request(.write, expiresIn: 5_000)), .started)
        clock.timers[1].fire()
        XCTAssertEqual(events("cancelled").count, 1)
        XCTAssertTrue(events("tagLost").isEmpty)
    }

    func testRelayPastTheWindowRefusesEvenIfTheTimerHasNotFired() async {
        open(.program, expiresIn: 60_000)
        clock.nowMs += 60_001
        machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
        await settle()
        XCTAssertTrue(tag.sent.isEmpty)
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertTrue(events("apdu").isEmpty)
    }

    func testTagFoundPastTheWindowIsNotHeld() {
        XCTAssertEqual(machine.start(request(.program, expiresIn: 1_000)), .started)
        clock.nowMs += 1_000
        machine.portDetected(tag)
        XCTAssertTrue(events("tagSession").isEmpty)
        XCTAssertEqual(events("cancelled").count, 1)
    }

    func testResetClosesWithoutTellingThePage() {
        open()
        machine.reset()
        XCTAssertEqual(port.invalidated.count, 1)
        XCTAssertTrue(events("tagLost").isEmpty)
        XCTAssertFalse(machine.isActive)
    }

    // MARK: request parsing

    private func parse(_ body: [String: Any]) -> Result<TagSessionRequest, TagSessionRequest.Refusal> {
        TagSessionRequest.parse(body, nowMs: 1_000_000)
    }

    private let base: [String: Any] = ["id": "r1", "prompt": "Hold", "timeoutMs": 20_000]

    func testReadNeedsNoWindow() throws {
        let request = try parse(base).get()
        XCTAssertEqual(request.intent, .read)
        XCTAssertNil(request.expiresAt)
    }

    func testWriteAndProgramNeedAHoldAndAWindow() {
        for intent in ["write", "program"] {
            XCTAssertThrowsError(try parse(base.merging(["intent": intent]) { $1 }).get())
            XCTAssertThrowsError(try parse(base.merging(["intent": intent, "hold": "h"]) { $1 }).get())
            XCTAssertThrowsError(try parse(base.merging(["intent": intent, "expiresAt": 1_060_000]) { $1 }).get())
        }
    }

    func testWindowMustBeFutureAndWithinFiveMinutes() {
        func refusal(_ expiresAt: Int) -> TagSessionRequest.Refusal? {
            if case .failure(let refusal) = parse(base.merging(["intent": "program", "hold": "h", "expiresAt": expiresAt]) { $1 }) { return refusal }
            return nil
        }
        XCTAssertEqual(refusal(1_000_000), .window)
        XCTAssertEqual(refusal(999_999), .window)
        XCTAssertEqual(refusal(1_300_001), .window)
        XCTAssertNil(refusal(1_300_000))
        XCTAssertNil(refusal(1_000_001))
    }

    func testUnknownIntentAndBadFieldsAreInvalid() {
        XCTAssertThrowsError(try parse(base.merging(["intent": "blank"]) { $1 }).get())
        XCTAssertThrowsError(try parse(base.merging(["timeoutMs": 0]) { $1 }).get())
        XCTAssertThrowsError(try parse(base.merging(["id": ""]) { $1 }).get())
    }
}
