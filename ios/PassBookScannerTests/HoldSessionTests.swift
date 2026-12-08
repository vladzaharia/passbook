import XCTest
@testable import PassBookScanner

/// The machine with a hold source: only a hold the shell fetched and verified unlocks a write, a lock or program frames.
@MainActor
final class HoldSessionTests: XCTestCase {
    private var emitter = RecordingEmitter()
    private var clock = FakeClock()
    private var port = FakePort()
    private var holds: StubHolds!
    private var machine: TagSessionMachine!

    override func setUp() async throws {
        emitter = RecordingEmitter()
        clock = FakeClock()
        port = FakePort()
        holds = StubHolds(now: { [clock] in clock.nowMs })
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" }, holds: holds)
    }

    private func settle() async { for _ in 0..<40 { await Task.yield() } }
    private func events(_ name: String) -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == name } }

    private func open(_ tag: HeldTag, _ intent: ReaderIntent, lock: Bool = false, expiresIn: Int = 60_000) async {
        var request = TagSessionRequest(id: "r1", prompt: "Hold tag", timeoutMs: 20_000, intent: intent,
                                        hold: intent == .read ? nil : "h1", expiresAt: intent == .read ? nil : clock.nowMs + expiresIn)
        request.lock = lock
        XCTAssertEqual(machine.start(request), .started)
        machine.portDetected(tag)
        await settle()
    }

    private func relay(_ apdus: [String]) async -> [String: Any] {
        machine.relay(id: "a\(events("apdu").count)", session: "S1", apdus: apdus)
        await settle()
        return events("apdu").last ?? [:]
    }

    private func command(_ frames: [String]) async -> [String: Any] {
        machine.command(id: "c\(events("tagCommand").count)", session: "S1", frames: frames)
        await settle()
        return events("tagCommand").last ?? [:]
    }

    // MARK: open

    func testVerifiedWriteHoldAnswersTagSessionHold() async {
        holds.intent = .write
        holds.lock = .password
        await open(WriteTag(type: "type2", chip: "ntag213"), .write, lock: true)
        let event = events("tagSessionHold")[0]
        XCTAssertEqual(event["id"] as? String, "r1")
        XCTAssertEqual(event["session"] as? String, "S1")
        XCTAssertEqual(event["intent"] as? String, "write")
        XCTAssertEqual(event["lock"] as? String, "password")
        XCTAssertEqual(event["expiresAt"] as? Int, clock.nowMs + 60_000)
    }

    func testAnInventedHoldCannotWriteOrLock() async {
        holds.missing = true
        let tag = WriteTag(type: "type2", chip: "ntag213")
        await open(tag, .write, lock: true)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UNVERIFIED")
        XCTAssertTrue(events("tagSessionHold").isEmpty)
        let answer = await command(["A22B01020304"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(tag.frames, [])
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([["type": "U", "value": "https://passbook.mobile/t/AbCdEfGhIjKlMnOpQrStUv"]]), lock: true)
        await settle()
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "UNSUPPORTED")
    }

    func testNoFetcherFailsClosed() async {
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" })
        await open(FakeTag(), .program)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UNVERIFIED")
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testPasswordFramesNeedTheVerifiedLevelAndThePagesRequest() async {
        // The page asks for a lock, the hold says none: the PWD page stays refused.
        holds.lock = .none
        let none = WriteTag(type: "type2", chip: "ntag213")
        await open(none, .write, lock: true)
        let refused = await command(["A22B01020304"])
        XCTAssertEqual(refused["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(none.frames, ["PAGE3"])
        // The hold says password but the page did not ask for it: a flag only narrows.
        emitter = RecordingEmitter()
        port = FakePort()
        holds = StubHolds(now: { [clock] in clock.nowMs })
        holds.lock = .password
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" }, holds: holds)
        let narrow = WriteTag(type: "type2", chip: "ntag213")
        await open(narrow, .write, lock: false)
        let narrowed = await command(["A22B01020304"])
        XCTAssertEqual(narrowed["refused"] as? String, "APDU_REFUSED")
        // Both: allowed.
        emitter = RecordingEmitter()
        port = FakePort()
        holds = StubHolds(now: { [clock] in clock.nowMs })
        holds.lock = .password
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" }, holds: holds)
        let both = WriteTag(type: "type2", chip: "ntag213")
        await open(both, .write, lock: true)
        let sent = await command(["A22B01020304"])
        XCTAssertNil(sent["refused"])
        XCTAssertEqual(both.frames, ["PAGE3", "A22B01020304"])
    }

    func testUidMismatchIsRefusedAndTheWriteSessionStaysRead() async {
        holds.uid = "04FFFFFFFFFFFF"
        let tag = WriteTag(type: "type2", chip: "ntag213")
        await open(tag, .write)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UID_MISMATCH")
        XCTAssertTrue(machine.isActive)
        let answer = await command(["A20400000000"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED")
    }

    func testARefusedStartHoldLeavesAReadSessionAndProgramFramesEndIt() async {
        holds.uid = "04FFFFFFFFFFFF"
        holds.intent = .program
        await open(FakeTag(), .program)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UID_MISMATCH")
        XCTAssertTrue(machine.isActive)
        XCTAssertTrue(events("tagLost").isEmpty)
        let answer = await relay(["9071000002000000"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testIntentMismatchAtStartLeavesAReadSession() async {
        holds.intent = .write
        await open(FakeTag(), .program)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_INTENT_MISMATCH")
        XCTAssertTrue(machine.isActive)
    }

    func testARefusedHoldFrameEndsTheSession() async {
        holds.uid = "04FFFFFFFFFFFF"
        holds.intent = .program
        await open(FakeTag(), .read)
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .program)
        await settle()
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UID_MISMATCH")
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testTheWindowIsCappedAtFiveMinutes() async {
        holds.intent = .write
        holds.ttl = 3_600_000
        await open(WriteTag(type: "type2", chip: "ntag213"), .write, expiresIn: 60_000)
        XCTAssertEqual(events("tagSessionHold")[0]["expiresAt"] as? Int, clock.nowMs + 300_000)
    }

    func testAnExpiredHoldIsRefused() async {
        holds.intent = .write
        holds.ttl = 0
        await open(WriteTag(type: "type2", chip: "ntag213"), .write)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_EXPIRED")
    }

    func testAFrameAfterTheVerifiedWindowAnswersHoldExpired() async {
        holds.intent = .program
        holds.ttl = 10_000
        let tag = FakeTag()
        await open(tag, .program, expiresIn: 60_000)
        clock.mono += 10_000
        let answer = await relay(["00A4040000"])
        XCTAssertEqual(answer["refused"] as? String, "HOLD_EXPIRED")
        XCTAssertEqual(events("tagLost").count, 1)
    }

    // MARK: read keyless frames

    func testReadSessionAllowsOnlyTheKeylessNtag424Reads() async {
        let tag = FakeTag()
        tag.answers["9060000000"] = [0x04, 0x91, 0xAF]
        await open(tag, .read)
        var answer: [String: Any]
        // The answer ends 91AF, so each frame is its own op; the continuation is allowed only after it.
        for frame in ["9060000000", "90AF000000", "903C0000010000"] {
            answer = await relay([frame])
            XCTAssertNil(answer["refused"], frame)
        }
        XCTAssertEqual(tag.sent, ["9060000000", "90AF000000", "903C0000010000"])
        answer = await relay(["9071000002000000"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED")
        XCTAssertFalse(machine.isActive, "a refusal ends a read session")
        XCTAssertEqual(events("tagLost").count, 1)
    }

    func testAContinuationWithoutItsFirstFrameIsRefusedAndEndsTheSession() async {
        await open(FakeTag(), .read)
        let answer = await relay(["90AF000000"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED")
        XCTAssertFalse(machine.isActive)
        XCTAssertEqual(events("tagLost").count, 1)
    }

    // MARK: tagSessionHold

    func testTagSessionHoldUpgradesAReadSession() async {
        holds.intent = .program
        holds.purpose = .rekey
        let tag = FakeTag()
        await open(tag, .read)
        machine.upgrade(id: "u1", session: "S1", hold: "h9", intent: .program)
        await settle()
        let event = events("tagSessionHold")[0]
        XCTAssertEqual(event["id"] as? String, "u1")
        XCTAssertEqual(event["intent"] as? String, "program")
        XCTAssertEqual(holds.fetched, ["h9"])
        let after = await relay(["9071000002000000"])
        XCTAssertNil(after["refused"])
    }

    func testTagSessionHoldOnAWriteOrUnknownSessionIsNotRead() async {
        await open(WriteTag(type: "type2", chip: "ntag213"), .write)
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .write)
        machine.upgrade(id: "u2", session: "nope", hold: "h1", intent: .program)
        await settle()
        let failed = events("tagHoldFailed")
        XCTAssertEqual(failed.map { $0["code"] as? String }, ["SESSION_NOT_READ", "SESSION_NOT_READ"])
        XCTAssertTrue(events("tagLost").isEmpty)
        XCTAssertTrue(machine.isActive)
    }

    func testTheFirstHoldIdFixesTheSession() async {
        holds.intent = .program
        await open(FakeTag(), .read)
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .program)
        await settle()
        machine.upgrade(id: "u2", session: "S1", hold: "h2", intent: .program)
        await settle()
        XCTAssertEqual(events("tagSessionHold").count, 1)
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UNVERIFIED")
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(holds.fetched, ["h1"])
    }

    func testARepeatOfTheSameHoldFetchesAgainAndMayAddABind() async {
        holds.intent = .program
        holds.purpose = .blank
        await open(FakeTag(), .read)
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .program)
        await settle()
        holds.bind = HoldBind(challenge: String(repeating: "ab", count: 16), part2Sha256: String(repeating: "cd", count: 32))
        machine.upgrade(id: "u2", session: "S1", hold: "h1", intent: .program)
        await settle()
        XCTAssertEqual(events("tagSessionHold").count, 2)
        XCTAssertEqual(holds.fetched, ["h1", "h1"])
        XCTAssertTrue(machine.isActive)
        // Dropping the bind again ends the session.
        holds.bind = nil
        machine.upgrade(id: "u3", session: "S1", hold: "h1", intent: .program)
        await settle()
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UNVERIFIED")
        XCTAssertFalse(machine.isActive)
    }

    func testAChangedPurposeEndsTheSession() async {
        holds.intent = .program
        holds.purpose = .rekey
        await open(FakeTag(), .read)
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .program)
        await settle()
        holds.purpose = .blank
        machine.upgrade(id: "u2", session: "S1", hold: "h1", intent: .program)
        await settle()
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UNVERIFIED")
        XCTAssertFalse(machine.isActive)
    }

    func testASecondHoldWhileOneIsInFlightEndsTheSession() async {
        holds.intent = .program
        await open(FakeTag(), .read)
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .program)
        machine.upgrade(id: "u2", session: "S1", hold: "h1", intent: .program)
        await settle()
        XCTAssertEqual(events("tagHoldFailed")[0]["code"] as? String, "HOLD_UNVERIFIED")
        XCTAssertFalse(machine.isActive)
    }

    // MARK: G-8 90 71

    func testBlankHoldAllowsOneExactAuthenticateFrameAndNoMore() async {
        holds.intent = .program
        holds.purpose = .blank
        let tag = FakeTag()
        await open(tag, .program)
        var answer = await relay(["9071000002000000"])
        XCTAssertNil(answer["refused"])
        // A repeated hold does not reset the count.
        machine.upgrade(id: "u1", session: "S1", hold: "h1", intent: .program)
        await settle()
        answer = await relay(["9071000002000000"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED", "one before the lift is spent, across a re-fetch")
        XCTAssertEqual(tag.sent, ["9071000002000000"])
        XCTAssertFalse(machine.isActive)
    }

    func testBlankHoldRefusesAnyOtherKeyNoAndEndsTheSession() async {
        holds.intent = .program
        holds.purpose = .blank
        await open(FakeTag(), .program)
        let answer = await relay(["9071000002000100"])
        XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED", "keyNo 01")
        XCTAssertFalse(machine.isActive)
        XCTAssertEqual(events("tagLost").count, 1)
    }

    func testRekeyHoldHasNoCountAndNoKeyNoRule() async {
        holds.intent = .program
        holds.purpose = .rekey
        let tag = FakeTag()
        await open(tag, .program)
        for _ in 0..<3 {
            let answer = await relay(["9071000002000000"])
            XCTAssertNil(answer["refused"])
        }
        let other = await relay(["9071000002000100"])
        XCTAssertNil(other["refused"])
    }

    func testProgramHoldWithoutPurposeAllowsAuthenticate() async {
        holds.intent = .program
        let answer = await {
            await open(FakeTag(), .program)
            return await relay(["9071000002000000"])
        }()
        XCTAssertNil(answer["refused"])
    }

    func testBlankHoldWithoutABindRefusesWritesAndKeyChanges() async {
        for frame in ["908D0000010000", "905F0000010000", "90C40000010000"] {
            holds.intent = .program
            holds.purpose = .blank
            holds.bind = nil
            machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" }, holds: holds)
            let tag = FakeTag()
            await open(tag, .program)
            let answer = await relay([frame])
            XCTAssertEqual(answer["refused"] as? String, "APDU_REFUSED", frame)
            XCTAssertEqual(tag.sent, [])
        }
    }

    func testBlankHoldWithoutABindAllowsPartOneAndTheKeylessReads() async {
        holds.intent = .program
        holds.purpose = .blank
        let tag = FakeTag()
        await open(tag, .program)
        let answer = await relay(["9060000000", "903C0000010000", "9071000002000000"])
        XCTAssertNil(answer["refused"])
        XCTAssertEqual(tag.sent, ["9060000000", "903C0000010000", "9071000002000000"])
    }

    func testBlankHoldWithABindAllowsWritesAsBefore() async {
        holds.intent = .program
        holds.purpose = .blank
        holds.bind = HoldBind(challenge: String(repeating: "ab", count: 16), part2Sha256: String(repeating: "cd", count: 32))
        let tag = FakeTag()
        await open(tag, .program)
        let answer = await relay(["908D0000010000", "905F0000010000", "90C40000010000"])
        XCTAssertNil(answer["refused"])
        XCTAssertEqual(tag.sent.count, 3)
    }

    func testRekeyHoldWithoutABindStillAllowsWrites() async {
        holds.intent = .program
        holds.purpose = .rekey
        let answer = await {
            await open(FakeTag(), .program)
            return await relay(["908D0000010000"])
        }()
        XCTAssertNil(answer["refused"])
    }

    // MARK: vector presence

    /// The zero-key lift vectors belong to I9b: the file may exist and breaks nothing here.
    func testTheZeroKeyLiftVectorFileIsIgnored() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let path = root.appendingPathComponent("test/vectors/ev2-zero-key-lift.json")
        if let data = try? Data(contentsOf: path) { XCTAssertNotNil(try JSONSerialization.jsonObject(with: data)) }
    }
}
