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
    /// A wall-clock change moves the monotonic clock too, unless a test sets `syncMono` false.
    var nowMs = 1_000_000 { didSet { if syncMono { mono += nowMs - oldValue } } }
    var mono = 0
    var syncMono = true
    var monotonicMs: Int { mono }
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
    var alerts: [String] = []
    func begin() { began += 1 }
    func restartPolling() { restarted += 1 }
    func invalidate(message: String?) { invalidated.append(message) }
    func setAlert(_ message: String) { alerts.append(message) }
}

@MainActor
final class FakeTag: HeldTag {
    var read = TagReadResult(uid: "04010203040506", uidRandom: false, tech: "isodep", ndef: nil)
    var answers: [String: [UInt8]] = [:]
    var fails = false
    var transportFailure: TagTransportError?
    /// Holds the next exchange open until the test resumes it.
    var hang = false
    var pending: CheckedContinuation<[UInt8], Error>?
    private(set) var sent: [String] = []

    func transceive(_ apdu: [UInt8]) async throws -> [UInt8] {
        struct Gone: Error {}
        if let transportFailure { throw transportFailure }
        sent.append(ApduAllowList.hex(apdu))
        if fails { throw Gone() }
        if hang { return try await withCheckedThrowingContinuation { pending = $0 } }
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
    private var holds: StubHolds!
    private let state = BridgeState()

    override func setUp() async throws {
        emitter = RecordingEmitter()
        clock = FakeClock()
        port = FakePort()
        tag = FakeTag()
        active = []
        holds = StubHolds(now: { [clock] in clock.nowMs })
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port },
                                    newSessionId: { "S1" }, onActiveChange: { [unowned self] in active.append($0) },
                                    holds: holds, recordEnabled: { [state] in state.handshake.tagReadRecord })
    }

    private func request(_ intent: ReaderIntent = .read, expiresIn: Int? = nil) -> TagSessionRequest {
        TagSessionRequest(id: "r1", prompt: "Hold tag", timeoutMs: 20_000, intent: intent,
                          hold: intent == .read ? nil : "h1", expiresAt: expiresIn.map { clock.nowMs + $0 })
    }

    private func settle() async { for _ in 0..<30 { await Task.yield() } }

    private func events(_ name: String) -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == name } }

    private func open(_ intent: ReaderIntent = .read, expiresIn: Int? = nil) async {
        holds.intent = intent
        holds.ttl = expiresIn ?? 60_000
        XCTAssertEqual(machine.start(request(intent, expiresIn: expiresIn)), .started)
        machine.portDetected(tag)
        await settle()
    }

    func testStartBeginsTheSheetAndMarksTheSessionActive() {
        XCTAssertEqual(machine.start(request()), .started)
        XCTAssertEqual(port.began, 1)
        XCTAssertEqual(active, [true])
        XCTAssertTrue(machine.isActive)
    }

    func testTagFoundEmitsTheSessionAndTheWidenedRead() async {
        await open()
        let event = events("tagSession")[0]
        XCTAssertEqual(event["id"] as? String, "r1")
        XCTAssertEqual(event["session"] as? String, "S1")
        let wire = event["tag"] as? [String: Any]
        XCTAssertEqual(wire?["uid"] as? String, "04010203040506")
        XCTAssertEqual(wire?["source"] as? String, "native")
    }

    func testSessionReadIncludesOnlyNegotiatedCompleteRecordBytes() async throws {
        tag.read = TagReadResult(uid: "04A2240BFF6E80", uidRandom: false, tech: "a",
            ndef: .init(type: "U", value: "https://passbook.mobile/t/abcdefghijklmnopqrstuv"))
        tag.read.type = "type2"
        // Payload of "record 1" in test/vectors/tag-record-read.json.
        let bytes = "EQoACAUgGAALCBgoOEhYaHgBABcACQAKygQttbZh-CaUUeMqtNDEGsWzDuwq7iD6FmQUtEAXZY8IWfpmpC3uiuvUoWwZyA0hXk5n9dDVEHvmJnIf6m5lMg"
        tag.read.capture = .init(state: "present", bytes: bytes)
        state.handshake.hello(version: 2, versions: [1, 2], features: ["tagProgram"])
        await open()
        let legacy = try XCTUnwrap(events("tagSession").last?["tag"] as? [String: Any])
        XCTAssertNil(legacy["record"])
        XCTAssertEqual(legacy["incomplete"] as? Bool, true)
        machine.end(session: "S1", message: nil)

        state.handshake.hello(version: 2, versions: [1, 2], features: ["tagProgram", "tagReadRecord"])
        await open()
        let read = try XCTUnwrap(events("tagSession").last?["tag"] as? [String: Any])
        XCTAssertEqual(read["record"] as? [String: String], ["location": "type2", "state": "present", "bytes": bytes])
        XCTAssertNil(read["incomplete"])
        machine.end(session: "S1", message: nil)

        tag.read.capture = .init(state: "malformed")
        await open()
        let failed = try XCTUnwrap(events("tagSession").last?["tag"] as? [String: Any])
        XCTAssertEqual(failed["record"] as? [String: String], ["location": "type2", "state": "malformed"])
        XCTAssertEqual(failed["incomplete"] as? Bool, true)
    }

    func testSecondSessionIsRefusedWhileOneIsOpen() async {
        await open()
        XCTAssertEqual(machine.start(request()), .busy)
        XCTAssertEqual(port.began, 1)
    }

    func testNoPortMeansUnavailable() {
        let none = TagSessionMachine(emitter: emitter, clock: clock, makePort: { _, _ in nil })
        XCTAssertEqual(none.start(request()), .unavailable)
        XCTAssertFalse(none.isActive)
    }

    func testRelayAnswersInOrderAndStopsAtAFailingStatusWord() async {
        await open()
        tag.answers["00B000000F"] = [0x04, 0xAA, 0x6A, 0x82]
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F", "00A4000C02E103"])
        await settle()
        let event = events("apdu")[0]
        XCTAssertEqual(event["responses"] as? [String], ["04AA6A82"])
        XCTAssertNil(event["refused"])
        XCTAssertEqual(tag.sent, ["00B000000F"])
    }

    func testRelayContinuesWhileStatusIsOk() async {
        await open()
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F", "00A4000C02E103"])
        await settle()
        XCTAssertEqual(events("apdu")[0]["responses"] as? [String], ["9000", "9000"])
    }

    func testRefusedApduNeverReachesTheTagAndEndsTheList() async {
        await open(.read)
        machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
        await settle()
        let event = events("apdu")[0]
        XCTAssertEqual(event["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(event["responses"] as? [String], [])
        XCTAssertTrue(tag.sent.isEmpty)
    }

    func testProgramIntentRelaysANativeCommand() async {
        await open(.program, expiresIn: 60_000)
        machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
        await settle()
        XCTAssertEqual(tag.sent, ["9071000000"])
        XCTAssertNil(events("apdu")[0]["refused"])
    }

    func testRelayForAnotherSessionIsRefused() async {
        await open()
        machine.relay(id: "a1", session: "other", apdus: ["FFCA000000"])
        await settle()
        XCTAssertEqual(events("apdu").count, 1)
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(events("apdu")[0]["responses"] as? [String], [])
        XCTAssertTrue(tag.sent.isEmpty)
    }

    func testRelayWithNoSessionAtAllIsRefused() async {
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F"])
        XCTAssertEqual(events("apdu").count, 1)
        XCTAssertEqual(events("apdu")[0]["id"] as? String, "a1")
        XCTAssertEqual(events("apdu")[0]["responses"] as? [String], [])
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
    }

    func testRelayAfterTheSessionEndedIsRefused() async {
        await open()
        machine.end(session: "S1", message: nil)
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F"])
        await settle()
        XCTAssertEqual(events("apdu").count, 1)
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
        XCTAssertTrue(tag.sent.isEmpty)
    }

    func testAnEndDuringAnExchangeAnswersTheOpInFlightOnce() async {
        await open()
        tag.hang = true
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F", "00B000000F"])
        await settle()
        machine.portEnded()
        XCTAssertEqual(emitter.events.compactMap { $0["event"] as? String }.suffix(2), ["apdu", "tagLost"])
        XCTAssertEqual(events("apdu")[0]["id"] as? String, "a1")
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
        tag.pending?.resume(returning: [0x90, 0x00])
        await settle()
        XCTAssertEqual(events("apdu").count, 1)
        XCTAssertEqual(tag.sent.count, 1)
    }

    func testPageEndDuringAnExchangeAnswersTheOpInFlight() async {
        await open()
        tag.hang = true
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F"])
        await settle()
        machine.end(session: "S1", message: nil)
        XCTAssertEqual(events("apdu").count, 1)
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
        tag.pending?.resume(returning: [0x90, 0x00])
        await settle()
        XCTAssertEqual(events("apdu").count, 1)
    }

    func testMalformedFrameIsRefusedAndEndsTheSession() async {
        for failure in [TagTransportError.malformed, .unsupported] {
            await open()
            emitter.events.removeAll()
            tag.transportFailure = failure
            machine.relay(id: "a1", session: "S1", apdus: ["00B000000F"])
            await settle()
            XCTAssertEqual(events("apdu").count, 1)
            XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
            XCTAssertEqual(events("tagLost").count, 1)
            XCTAssertFalse(machine.isActive)
        }
    }

    func testReaderPseudoApdusNeverReachTheCard() async {
        for apdu in ["FFCA000000", "FFB000000F"] {
            XCTAssertTrue(ApduAllowList.isAllowed(apdu, intent: .read), "the list allows it; the transport must not send it")
            await open()
            machine.relay(id: "a1", session: "S1", apdus: [apdu])
            await settle()
            XCTAssertTrue(tag.sent.isEmpty, apdu)
            XCTAssertEqual(events("apdu").last?["refused"] as? String, "APDU_REFUSED", apdu)
            machine.reset()
        }
    }

    func testBackgroundResetTellsThePage() async {
        await open()
        machine.reset(notify: true)
        XCTAssertEqual(events("tagLost")[0]["session"] as? String, "S1")
        XCTAssertEqual(port.invalidated.count, 1)
        XCTAssertFalse(machine.isActive)
    }

    /// Under the production options (`passThrough` false, no chip, no lock) nothing the vectors refuse may reach
    /// the tag, and every refusal must come back as `refused`.
    func testProductionOptionsNeverSendWhatTheVectorsRefuse() async throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/reader-allow-list.json"))
        let cases = try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["apdu"] as? [[String: Any]])
        var refusedCount = 0
        for c in cases where c["allowed"] as? Bool == false {
            try await setUp()
            let intent = try XCTUnwrap(ReaderIntent(rawValue: c["intent"] as! String))
            await open(intent, expiresIn: intent == .read ? nil : 60_000)
            let apdu = c["apdu"] as! String
            machine.relay(id: "a", session: "S1", apdus: [apdu])
            await settle()
            XCTAssertTrue(tag.sent.isEmpty, "\(c)")
            XCTAssertEqual(events("apdu").first?["refused"] as? String, "APDU_REFUSED", "\(c)")
            refusedCount += 1
        }
        XCTAssertGreaterThan(refusedCount, 100)
    }

    func testConcurrentRelayIsRefused() async {
        await open()
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F"])
        machine.relay(id: "a2", session: "S1", apdus: ["00B000000F"])
        await settle()
        let apdus = events("apdu")
        XCTAssertEqual(apdus.first?["id"] as? String, "a2")
        XCTAssertEqual(apdus.first?["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(apdus.last?["id"] as? String, "a1")
    }

    func testTransceiveFailureIsATagLost() async {
        await open()
        tag.fails = true
        machine.relay(id: "a1", session: "S1", apdus: ["00B000000F"])
        await settle()
        XCTAssertEqual(emitter.events.compactMap { $0["event"] as? String }.suffix(2), ["apdu", "tagLost"])
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(events("tagLost")[0]["session"] as? String, "S1")
        XCTAssertEqual(port.invalidated.count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testEndClosesTheSheetAndFreesTheSlot() async {
        await open()
        machine.end(session: "wrong", message: nil)
        XCTAssertTrue(machine.isActive)
        machine.end(session: "S1", message: "Done.")
        XCTAssertEqual(port.invalidated, ["Done."])
        XCTAssertFalse(machine.isActive)
        XCTAssertEqual(active, [true, false])
        XCTAssertEqual(machine.start(request()), .started)
    }

    func testEndWithTheOpIdClosesASessionStillWaitingQuietly() {
        XCTAssertEqual(machine.start(request()), .started)
        machine.end(session: "r1", message: nil)
        XCTAssertEqual(port.invalidated.count, 1)
        XCTAssertNil(port.invalidated.first ?? nil)
        XCTAssertFalse(machine.isActive)
        XCTAssertEqual(active, [true, false])
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testEndNamingNeitherIdWhileWaitingIsANoOp() {
        XCTAssertEqual(machine.start(request()), .started)
        machine.end(session: "other", message: nil)
        machine.end(session: "S1", message: nil)
        XCTAssertTrue(port.invalidated.isEmpty)
        XCTAssertTrue(machine.isActive)
    }

    func testEndWithTheOpIdAfterATagIsHeldDoesNotEndTheHeldSession() async {
        await open()
        machine.end(session: "r1", message: nil)
        XCTAssertTrue(port.invalidated.isEmpty)
        XCTAssertTrue(machine.isActive)
        machine.end(session: "S1", message: nil)
        XCTAssertEqual(port.invalidated.count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testCancelledSheetBeforeATagIsReportedCancelled() {
        XCTAssertEqual(machine.start(request()), .started)
        machine.portEnded()
        XCTAssertEqual(events("tagLost").first?["session"] as? String, "r1")
        XCTAssertTrue(events("cancelled").isEmpty)
        XCTAssertFalse(machine.isActive)
        XCTAssertTrue(port.invalidated.isEmpty)
    }

    func testSheetTimeoutBeforeATagIsCancelled() {
        XCTAssertEqual(machine.start(request()), .started)
        XCTAssertEqual(clock.timers[0].ms, 20_000)
        clock.timers[0].fire()
        XCTAssertEqual(events("tagLost").first?["session"] as? String, "r1")
        XCTAssertTrue(events("cancelled").isEmpty)
        XCTAssertEqual(port.invalidated, ["Timed out."])
        XCTAssertFalse(machine.isActive)
    }

    func testSheetEndingAfterATagIsATagLost() async {
        await open()
        machine.portEnded()
        XCTAssertEqual(events("tagLost")[0]["session"] as? String, "S1")
    }

    func testHoldTimerBoundsAProgramSessionWithItsOwnClock() async {
        await open(.program, expiresIn: 60_000)
        // The sheet and claimed-window timers, then the verified window's own.
        XCTAssertEqual(clock.timers.count, 3)
        XCTAssertEqual(clock.timers[2].ms, 60_000)
        XCTAssertTrue(clock.timers[0].cancelled, "the sheet timeout no longer applies once the tag is held")
        XCTAssertTrue(clock.timers[1].cancelled, "the page's claimed expiry is replaced by the verified one")
        clock.timers[2].fire()
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(port.invalidated, ["Timed out."])
        XCTAssertFalse(machine.isActive)
    }

    func testHoldExpiryBeforeATagIsCancelled() {
        XCTAssertEqual(machine.start(request(.write, expiresIn: 5_000)), .started)
        clock.timers[1].fire()
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(events("tagLost").first?["session"] as? String, "r1")
        XCTAssertTrue(events("cancelled").isEmpty)
    }

    func testRelayPastTheWindowRefusesEvenIfTheTimerHasNotFired() async {
        await open(.program, expiresIn: 60_000)
        clock.nowMs += 60_001
        machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
        await settle()
        XCTAssertTrue(tag.sent.isEmpty)
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(events("apdu").count, 1)
        XCTAssertEqual(events("apdu")[0]["refused"] as? String, "HOLD_EXPIRED")
    }

    func testTagFoundPastTheWindowIsNotHeld() {
        XCTAssertEqual(machine.start(request(.program, expiresIn: 1_000)), .started)
        clock.nowMs += 1_000
        machine.portDetected(tag)
        XCTAssertTrue(events("tagSession").isEmpty)
        XCTAssertEqual(events("tagLost").first?["session"] as? String, "r1")
        XCTAssertTrue(events("cancelled").isEmpty)
    }

    func testResetClosesWithoutTellingThePage() async {
        await open()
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
