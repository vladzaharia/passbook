import XCTest
@testable import PassBookScanner

/// A held tag that answers Type 2 frames from a script and NDEF calls from settable results.
@MainActor
final class WriteTag: HeldTag {
    var read: TagReadResult
    /// Answers to frames, in order, after the app's own page 3 read (the first exchange).
    var script: [[UInt8]] = []
    var page3: [UInt8] = [0xE1, 0x10, 0x12, 0x00]
    private(set) var frames: [String] = []
    var lostOnFrame: Int?
    var info = NdefInfo(state: .readWrite, capacity: 144)
    var writeError: Error?
    var lockError: Error?
    var readBackResult: TagReadResult?
    private(set) var written: [NdefRecordBytes] = []
    private(set) var locked = false

    init(type: String, chip: String? = nil) {
        var tag = TagReadResult(uid: "04010203040506", uidRandom: false, tech: "a", ndef: nil)
        tag.type = type
        tag.chip = chip
        read = tag
        readBackResult = tag
    }

    func transceive(_ apdu: [UInt8]) async throws -> [UInt8] { [0x90, 0x00] }

    func sendType2(_ frame: [UInt8]) async throws -> [UInt8] {
        struct Gone: Error {}
        if frames.isEmpty && frame == [0x30, 0x03] {
            frames.append("PAGE3")
            return page3 + [UInt8](repeating: 0, count: 12)
        }
        if lostOnFrame == frames.count - 1 { throw Gone() }
        frames.append(ApduAllowList.hex(frame))
        return script.isEmpty ? [0x0A] : script.removeFirst()
    }

    func ndefInfo() async throws -> NdefInfo { info }
    func writeNDEF(_ records: [NdefRecordBytes]) async throws {
        if let writeError { throw writeError }
        written = records
    }
    func writeLock() async throws {
        if let lockError { throw lockError }
        locked = true
    }
    func readBack() async throws -> TagReadResult? { readBackResult }
}

@MainActor
final class TagWriteTests: XCTestCase {
    private var emitter = RecordingEmitter()
    private var clock = FakeClock()
    private var port = FakePort()
    private var machine: TagSessionMachine!
    private var holds: StubHolds!

    override func setUp() async throws {
        emitter = RecordingEmitter()
        clock = FakeClock()
        port = FakePort()
        holds = StubHolds(now: { [clock] in clock.nowMs })
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" }, holds: holds)
    }

    private func settle() async { for _ in 0..<40 { await Task.yield() } }
    private func events(_ name: String) -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == name } }

    private func open(_ tag: WriteTag, intent: ReaderIntent = .write, expiresIn: Int = 60_000, lock: TagLock = .none) async {
        holds.intent = intent
        holds.ttl = expiresIn
        holds.lock = lock
        let request = TagSessionRequest(id: "r1", prompt: "Hold tag", timeoutMs: 20_000, intent: intent,
                                        hold: intent == .read ? nil : "h1", expiresAt: intent == .read ? nil : clock.nowMs + expiresIn)
        XCTAssertEqual(machine.start(request), .started)
        machine.portDetected(tag)
        await settle()
    }

    private let link = ["type": "U", "value": "https://passbook.mobile/t/AbCdEfGhIjKlMnOpQrStUv"]

    // MARK: vectors

    private func vectorCases() throws -> [[String: Any]] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/tag-write.json"))
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(file["cases"] as? [[String: Any]])
    }

    private func bytes(_ hex: String) -> [UInt8] { ApduAllowList.bytes(hex) ?? [] }

    /// Every frame of every shared write vector passes the allow-list for its chip, with the lock flag when the case says so.
    func testSharedWriteVectorFramesAreAllowed() throws {
        var count = 0
        for c in try vectorCases() {
            guard let frames = c["frames"] as? [String] else { continue }
            let chip = try XCTUnwrap(Type2Chip(rawValue: c["chip"] as! String))
            let lock: TagLock = c["lockFlag"] as? Bool == true ? .permanent : .none
            let cc = bytes(c["cc"] as? String ?? "E1100000")
            for frame in frames {
                XCTAssertTrue(ApduAllowList.isType2FrameAllowed(frame, chip: chip, ccSize: Int(cc[2]), lock: lock), "\(c["name"] ?? "") \(frame)")
                count += 1
            }
        }
        XCTAssertGreaterThan(count, 300)
    }

    /// A frame outside the write list is refused for the same chip.
    func testFramesOutsideTheListAreRefused() {
        for frame in ["A200E1100000", "A201000000FF", "A202FFFF0000", "A2030000000F", "FFD600000400000000", "1A00"] {
            XCTAssertFalse(ApduAllowList.isType2FrameAllowed(frame, chip: .ntag213), frame)
        }
        // Page 4 of an unknown chip with no CC is not writable.
        XCTAssertFalse(ApduAllowList.isType2FrameAllowed("A20400000000", chip: .unknown))
        XCTAssertTrue(ApduAllowList.isType2FrameAllowed("A20400000000", chip: .unknown, ccSize: 6))
    }

    /// The non-lock, non-blank vectors run end to end through the machine: every frame is sent, every answer comes back.
    func testWriteVectorsRunThroughTheMachine() async throws {
        var ran = 0
        for c in try vectorCases() {
            guard let frames = c["frames"] as? [String], let responses = c["responses"] as? [String],
                  c["lockFlag"] as? Bool != true, c["blank"] == nil else { continue }
            setUpFresh()
            let tag = WriteTag(type: "type2", chip: c["chip"] as? String)
            tag.page3 = bytes(c["cc"] as? String ?? "E1100000")
            tag.script = responses.map(bytes)
            await open(tag)
            machine.command(id: "c1", session: "S1", frames: frames)
            await settle()
            let reply = try XCTUnwrap(events("tagCommand").first, "\(c["name"] ?? "")")
            XCTAssertNil(reply["refused"], "\(c["name"] ?? "")")
            XCTAssertEqual(reply["responses"] as? [String], responses.map { $0.uppercased() }, "\(c["name"] ?? "")")
            ran += 1
        }
        XCTAssertGreaterThan(ran, 20)
    }

    func testBlankUltralightFormatsOnlyWhilePageThreeReadsZero() async throws {
        let blank = try XCTUnwrap(vectorCases().first { $0["blank"] != nil })
        let format = try XCTUnwrap((blank["blank"] as? [String: Any])?["frame"] as? String)
        let chip = blank["chip"] as? String
        let tag = WriteTag(type: "type2", chip: chip)
        tag.page3 = [0, 0, 0, 0]
        await open(tag)
        machine.command(id: "c1", session: "S1", frames: [format])
        await settle()
        XCTAssertNil(events("tagCommand")[0]["refused"])
        // Page 3 now holds the CC: a second format frame is refused without being sent.
        machine.command(id: "c2", session: "S1", frames: [format])
        await settle()
        XCTAssertEqual(events("tagCommand")[1]["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(tag.frames, ["PAGE3", format])
        setUpFresh()
        let formatted = WriteTag(type: "type2", chip: chip)
        await open(formatted)
        machine.command(id: "c3", session: "S1", frames: [format])
        await settle()
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(formatted.frames, ["PAGE3"])
    }

    private func setUpFresh() {
        emitter = RecordingEmitter()
        clock = FakeClock()
        port = FakePort()
        holds = StubHolds(now: { [clock] in clock.nowMs })
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { [port] _, _ in port }, newSessionId: { "S1" }, holds: holds)
    }

    // MARK: tagCommand

    func testCommandRefusesLockFramesAndStopsTheRun() async throws {
        let permanent = try XCTUnwrap(vectorCases().first { $0["lockFlag"] as? Bool == true && ($0["chip"] as? String) == "ntag213" })
        let frames = try XCTUnwrap(permanent["frames"] as? [String])
        let tag = WriteTag(type: "type2", chip: "ntag213")
        await open(tag)
        machine.command(id: "c1", session: "S1", frames: frames)
        await settle()
        let reply = events("tagCommand")[0]
        XCTAssertEqual(reply["refused"] as? String, "APDU_REFUSED")
        XCTAssertLessThan((reply["responses"] as? [String])?.count ?? 99, frames.count)
    }

    func testCommandNeedsAWriteSessionOnAType2Tag() async {
        let read = WriteTag(type: "type2", chip: "ntag213")
        await open(read, intent: .read)
        machine.command(id: "c1", session: "S1", frames: ["3004"])
        await settle()
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "APDU_REFUSED")
        setUpFresh()
        let type4 = WriteTag(type: "type4")
        await open(type4)
        machine.command(id: "c2", session: "S1", frames: ["3004"])
        await settle()
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "APDU_REFUSED")
        machine.command(id: "c3", session: "WRONG", frames: ["3004"])
        XCTAssertEqual(events("tagCommand").count, 2)
        XCTAssertEqual(events("tagCommand")[1]["id"] as? String, "c3")
    }

    func testANakStopsTheRunAndIsReported() async {
        let tag = WriteTag(type: "type2", chip: "ntag213")
        tag.script = [[0x0A], [0x04], [0x0A]]
        await open(tag)
        machine.command(id: "c1", session: "S1", frames: ["A20400000000", "A20500000000", "A20600000000"])
        await settle()
        let reply = events("tagCommand")[0]
        XCTAssertEqual(reply["responses"] as? [String], ["0A", "04"])
        XCTAssertNil(reply["refused"])
    }

    func testCommandLostTagEndsTheSession() async {
        let tag = WriteTag(type: "type2", chip: "ntag213")
        tag.lostOnFrame = 0
        await open(tag)
        machine.command(id: "c1", session: "S1", frames: ["A20400000000"])
        await settle()
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertFalse(machine.isActive)
    }

    // MARK: hold expiry

    func testCommandAfterTheHoldExpiresEndsTheSession() async {
        let tag = WriteTag(type: "type2", chip: "ntag213")
        await open(tag, expiresIn: 5_000)
        clock.nowMs += 6_000
        machine.command(id: "c1", session: "S1", frames: ["A20400000000"])
        await settle()
        XCTAssertTrue(tag.frames.isEmpty || tag.frames == ["PAGE3"])
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "HOLD_EXPIRED")
    }

    func testSecureChipsRefuseABasicWrite() async {
        for chip in ["ntag424", "desfire"] {
            let tag = WriteTag(type: "type4", chip: chip)
            await open(tag)
            machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
            await settle()
            XCTAssertTrue(tag.written.isEmpty, chip)
            XCTAssertEqual(events("tagWriteFailed").last?["code"] as? String, "UNSUPPORTED", chip)
            machine.portEnded()
        }
    }

    func testSecureChipFromGetVersion() {
        XCTAssertEqual(TagProbe.secureChip(Data([0x04, 0x04, 0x02, 0x30, 0x00, 0x11, 0x05])), "ntag424")
        XCTAssertEqual(TagProbe.secureChip(Data([0x04, 0x01, 0x01, 0x12, 0x00, 0x1A, 0x05])), "desfire")
        XCTAssertEqual(TagProbe.secureChip(Data()), "desfire")
    }

    func testSettingTheWallClockBackDoesNotExtendTheHold() async {
        let tag = WriteTag(type: "type2", chip: "ntag213")
        await open(tag, expiresIn: 5_000)
        clock.syncMono = false
        clock.nowMs -= 3_600_000
        clock.mono += 6_000
        machine.command(id: "c1", session: "S1", frames: ["A20400000000"])
        await settle()
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "HOLD_EXPIRED")
    }

    func testSettingTheWallClockForwardDoesNotEndTheHoldEarly() async {
        let tag = WriteTag(type: "type2", chip: "ntag213")
        await open(tag, expiresIn: 5_000)
        clock.syncMono = false
        clock.nowMs += 3_600_000
        machine.command(id: "c1", session: "S1", frames: ["A20400000000"])
        await settle()
        XCTAssertTrue(events("tagLost").isEmpty)
    }

    func testWriteAfterTheHoldExpiresIsRefused() async {
        let tag = WriteTag(type: "type4")
        await open(tag, expiresIn: 5_000)
        clock.nowMs += 6_000
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
        await settle()
        XCTAssertTrue(tag.written.isEmpty)
        XCTAssertEqual(events("tagLost").count, 1)
    }

    func testTheHoldTimerEndsAnIdleWriteSession() async {
        let tag = WriteTag(type: "type4")
        await open(tag, expiresIn: 5_000)
        let timer = clock.timers.last
        XCTAssertEqual(timer?.ms, 5_000)
        timer?.fire()
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertEqual(port.invalidated.count, 1)
    }

    // MARK: tagWrite

    func testWriteThenReadBackThenDone() async throws {
        let tag = WriteTag(type: "type4")
        var back = tag.read
        back.ndefWritable = true
        tag.readBackResult = back
        await open(tag)
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
        await settle()
        let done = try XCTUnwrap(events("tagWritten").first)
        XCTAssertEqual(done["id"] as? String, "w1")
        XCTAssertEqual(done["session"] as? String, "S1")
        XCTAssertEqual((done["tag"] as? [String: Any])?["ndefWritable"] as? Bool, true)
        XCTAssertEqual(tag.written.count, 1)
        XCTAssertFalse(tag.locked)
        XCTAssertTrue(machine.isActive)
    }

    func testPermanentLockWritesTheLockOnlyWhenTheHoldAllowsIt() async {
        let refused = WriteTag(type: "type5")
        await open(refused)
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: true)
        await settle()
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "UNSUPPORTED")
        XCTAssertTrue(refused.written.isEmpty)
        setUpFresh()
        let tag = WriteTag(type: "type5")
        await open(tag, lock: .permanent)
        machine.write(id: "w2", session: "S1", records: NdefWrite.records([link]), lock: true)
        await settle()
        XCTAssertEqual(events("tagWritten").count, 1)
        XCTAssertTrue(tag.locked)
    }

    func testWriteFailuresUseTheContractCodes() async {
        let cases: [(String, (WriteTag) -> Void)] = [
            ("TAG_READ_ONLY", { $0.info = NdefInfo(state: .readOnly, capacity: 144) }),
            ("TAG_READ_ONLY", { $0.writeError = TagWriteError.readOnly }),
            ("TAG_TOO_SMALL", { $0.info = NdefInfo(state: .readWrite, capacity: 10) }),
            ("TAG_TOO_SMALL", { $0.writeError = TagWriteError.tooSmall }),
            ("UNSUPPORTED", { $0.info = NdefInfo(state: .notSupported, capacity: 0) }),
            ("TAG_LOST", { $0.readBackResult = nil }),
        ]
        for (code, arrange) in cases {
            setUpFresh()
            let tag = WriteTag(type: "type4")
            arrange(tag)
            await open(tag)
            machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
            await settle()
            XCTAssertEqual(events("tagWriteFailed").first?["code"] as? String, code)
            XCTAssertTrue(events("tagWritten").isEmpty)
            XCTAssertTrue(machine.isActive, code)
        }
    }

    func testALostTagDuringWriteFailsTheOpAndEndsTheSession() async {
        let tag = WriteTag(type: "type3")
        tag.writeError = TagWriteError.lost
        await open(tag)
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
        await settle()
        XCTAssertEqual(events("tagWriteFailed").count, 1)
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "TAG_LOST")
        XCTAssertEqual(events("tagLost").count, 1)
        XCTAssertFalse(machine.isActive)
    }

    func testWriteRefusedOnType2ReadSessionsAndBadRecords() async {
        let type2 = WriteTag(type: "type2", chip: "ntag213")
        await open(type2)
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "UNSUPPORTED")
        setUpFresh()
        let read = WriteTag(type: "type4")
        await open(read, intent: .read)
        machine.write(id: "w2", session: "S1", records: NdefWrite.records([link]), lock: false)
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "UNSUPPORTED")
        setUpFresh()
        let tag = WriteTag(type: "type4")
        await open(tag)
        machine.write(id: "w3", session: "S1", records: NdefWrite.records([["type": "B", "value": "not base64!"]]), lock: false)
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "UNSUPPORTED")
        XCTAssertTrue(tag.written.isEmpty)
    }

    func testTheSheetTextStaysTerse() async {
        let tag = WriteTag(type: "type4")
        await open(tag)
        machine.write(id: "w1", session: "S1", records: NdefWrite.records([link]), lock: false)
        await settle()
        XCTAssertEqual(port.alerts, ["Writing. Hold still.", "Written."])
    }

    // MARK: NDEF limits

    func testRecordOver1024BytesIsRefusedNeverTruncated() {
        let long = String(repeating: "a", count: 1024)
        // 1024 characters of a URI is 1025 payload bytes with the prefix code.
        XCTAssertEqual(NdefWrite.records([["type": "U", "value": long]]), .failure(.tooLarge))
        XCTAssertEqual(NdefWrite.records([["type": "T", "value": String(repeating: "a", count: 1022)]]), .failure(.tooLarge))
        XCTAssertNotNil(try? NdefWrite.records([["type": "T", "value": String(repeating: "a", count: 1021)]]).get())
        XCTAssertNotNil(try? NdefWrite.records([["type": "U", "value": "https://" + String(repeating: "a", count: 1010)]]).get())
        // Multibyte text counts bytes, not characters.
        XCTAssertEqual(NdefWrite.records([["type": "T", "value": String(repeating: "é", count: 600)]]), .failure(.tooLarge))
        XCTAssertEqual(NdefWrite.records([["type": "U", "value": String(repeating: "a", count: 1025)]]), .failure(.invalid))
    }

    func testRecordEncodingAndMessageSize() throws {
        let uri = NdefWrite.uri("https://passbook.mobile/t/x")
        XCTAssertEqual(uri.payload.first, 0x04)
        XCTAssertEqual(String(decoding: uri.payload.dropFirst(), as: UTF8.self), "passbook.mobile/t/x")
        XCTAssertEqual(NdefWrite.messageSize([uri]), 2 + 1 + 1 + uri.payload.count)
        let big = NdefRecordBytes(tnf: 1, type: [0x54], payload: [UInt8](repeating: 0, count: 300))
        XCTAssertEqual(NdefWrite.messageSize([big]), 2 + 4 + 1 + 300)
        let record = try XCTUnwrap(try NdefWrite.records([["type": "B", "value": "AQID"]]).get().first)
        XCTAssertEqual(record, NdefRecordBytes(tnf: 5, type: [], payload: [1, 2, 3]))
        XCTAssertNil(NdefWrite.base64url("AQI="))
        XCTAssertNil(NdefWrite.base64url("AR"), "non-canonical trailing bits")
        XCTAssertEqual(NdefWrite.records([]), .failure(.invalid))
        XCTAssertEqual(NdefWrite.records(Array(repeating: link, count: 5)), .failure(.invalid))
    }

    // MARK: handler

    func testHandlerAdvertisesOnlyWhenAvailableAndClaimsTheOps() {
        var available = true
        let handler = TagWriteHandler(machine: machine, isAvailable: { available })
        XCTAssertEqual(handler.ops, ["tagCommand", "tagWrite"])
        XCTAssertEqual(handler.features, ["tagWrite", "tagWriteRecord"])
        available = false
        XCTAssertEqual(handler.features, [])
    }

    func testHandlerAnswersABadOpOnce() {
        let handler = TagWriteHandler(machine: machine, isAvailable: { true })
        let hello = BridgeMessage(op: "hello", version: 2, body: ["features": ["tagWrite"]], ready: true, wireVersion: 2, inForeground: true)
        handler.helloReceived(hello)
        let bad = BridgeMessage(op: "tagCommand", version: 2, body: ["id": "c1", "session": "S1", "frames": ["ZZ"]], ready: true, wireVersion: 2, inForeground: true)
        handler.handle(bad, reply: emitter)
        XCTAssertEqual(events("tagCommand").count, 1)
        XCTAssertEqual(events("tagCommand")[0]["refused"] as? String, "APDU_REFUSED")
        let write = BridgeMessage(op: "tagWrite", version: 2, body: ["id": "w1", "session": "S1", "ndef": [link], "lock": "weird"], ready: true, wireVersion: 2, inForeground: true)
        handler.handle(write, reply: emitter)
        XCTAssertEqual(events("tagWriteFailed")[0]["code"] as? String, "UNSUPPORTED")
    }
}
