import XCTest
@testable import PassBookScanner

@MainActor
final class SharedReaderFake: SharedCaptureReader {
    var confirmsRemoval = true
    var available = true
    var events: SharedCaptureEvents?
    var owners: [UUID] = []
    var stopped: [UUID] = []
    var owner: UUID?
    func acquire(owner: UUID) -> Bool {
        guard self.owner == nil else { return false }
        self.owner = owner
        return true
    }
    func release(owner: UUID) { if self.owner == owner { self.owner = nil } }
    func begin(owner: UUID, events: SharedCaptureEvents) { owners.append(owner); self.events = events }
    func stop(owner: UUID) { stopped.append(owner) }
    func detect(_ owner: UUID, _ observation: TagReadResult) { events?.sharedDetected(owner: owner, observation: observation) }
    func removed(_ owner: UUID) { events?.sharedRemoved(owner: owner) }
    func closed(_ owner: UUID, noCard: Bool) { events?.sharedClosed(owner: owner, noCard: noCard) }
}

@MainActor
final class SharedTrustFake: SharedCaptureTrust {
    var onQualificationChange: (() -> Void)?
    var qualified = true { didSet { onQualificationChange?() } }
    var current = true
    var mode = "test"
    var generation: UInt32 = 2
    var sealCount = 0
    var malformed = false
    func authorize(_ intent: SharedCaptureIntent, surface: SharedCaptureSurface) async -> SharedReaderLease? {
        let pass: String?
        switch surface {
        case .scanner: pass = nil
        case .holderAccount, .holderPass: pass = "pass"
        }
        return SharedReaderLease(mode: mode, orgId: "org", scannerId: "scanner", sessionId: "site",
                          actorDigest: String(repeating: "a", count: 64), readerId: "reader", holderPassId: pass,
                          readerGeneration: generation, writerGeneration: 3,
                          issuerPin: String(repeating: "B", count: 43), intent: intent, expiresAt: intent.expiresAt)
    }
    func remainsCurrent(_ lease: SharedReaderLease, surface: SharedCaptureSurface) async -> Bool { current }
    func seal(_ observation: TagReadResult, intent: SharedCaptureIntent, lease: SharedReaderLease) async -> SharedReaderEnvelope? {
        sealCount += 1
        return SharedReaderEnvelope(readerId: malformed ? "other" : lease.readerId,
            readerGeneration: lease.readerGeneration, ephemeral: Data(repeating: 0, count: 65).base64URL,
            iv: Data(repeating: 1, count: 12).base64URL, ciphertext: Data(repeating: 2, count: 18).base64URL,
            signature: Data(repeating: 3, count: 64).base64URL)
    }
}

@MainActor
final class SharedCaptureTests: XCTestCase {
    private let emitter = RecordingEmitter()
    private let clock = FakeClock()
    private let reader = SharedReaderFake()
    private let trust = SharedTrustFake()
    private var held = false
    private var surface: SharedCaptureSurface? = .scanner("/scan")
    private var handler: SharedCaptureHandler!
    private let id = "01900000-0000-7000-8000-000000000001"
    private let otherId = "01900000-0000-7000-8000-000000000003"
    private let key = "01900000-0000-7000-8000-000000000002"
    private let tag = TagReadResult(uid: "04AABBCCDDEE01", uidRandom: false, tech: "isodep",
                                    ndef: .init(type: "U", value: "https://example.test/private"))

    override func setUp() async throws {
        handler = SharedCaptureHandler(emitter: emitter, clock: clock, trust: trust, reader: reader,
                                       surface: { [unowned self] in surface }, busy: { false },
                                       onActive: { [unowned self] in held = $0 })
    }

    private func message(_ op: String, _ body: [String: Any], version: Int = 2, foreground: Bool = true) -> BridgeMessage {
        BridgeMessage(op: op, version: version, body: body, ready: true, wireVersion: version, inForeground: foreground)
    }
    private func hello() { handler.helloReceived(message("hello", ["features": ["sharedSunCapture"]])) }
    private func command(_ id: String? = nil, action: String = "check_in") -> [String: Any] {
        ["version": 2, "op": "sharedSunCapture", "id": id ?? self.id,
         "intent": ["idempotencyKey": key, "actionId": action, "expiresAt": clock.nowMs + 30_000,
                    "signature": String(repeating: "A", count: 43)]]
    }
    private func start(_ id: String? = nil) async {
        handler.handle(message("sharedSunCapture", command(id)), reply: emitter)
        await settle()
    }
    private func settle() async { for _ in 0..<80 { await Task.yield() } }
    private func names() -> [String] { emitter.events.compactMap { $0["event"] as? String } }

    func testDefaultQualificationAndNegotiationFailClosed() async {
        let disabled = SharedCaptureHandler(emitter: emitter, clock: clock, trust: nil, reader: nil,
                                            surface: { .scanner("/scan") }, busy: { false }, onActive: { _ in XCTFail("acquired") })
        XCTAssertTrue(disabled.features.isEmpty)
        XCTAssertTrue(handler.features.isEmpty)
        hello()
        XCTAssertEqual(handler.features, ["sharedSunCapture"])
        trust.qualified = false
        XCTAssertTrue(handler.features.isEmpty)
        trust.qualified = true
        reader.confirmsRemoval = false
        XCTAssertTrue(handler.features.isEmpty)
        reader.confirmsRemoval = true
        handler.helloReceived(message("hello", ["features": []]))
        await start()
        XCTAssertTrue(reader.owners.isEmpty, "a page must negotiate the v2 feature")
        hello()
        handler.handle(message("sharedSunCapture", command(), version: 1), reply: emitter)
        await settle()
        XCTAssertTrue(reader.owners.isEmpty)
    }

    func testOneSealedResultAndExclusiveReaderUntilConfirmedRemoval() async throws {
        hello(); await start()
        let owner = try XCTUnwrap(reader.owners.first)
        XCTAssertTrue(held)
        reader.detect(owner, tag); reader.detect(owner, tag)
        await settle()
        XCTAssertEqual(trust.sealCount, 1)
        XCTAssertEqual(names(), ["sharedSunCapture"])
        let json = String(data: try JSONSerialization.data(withJSONObject: emitter.events), encoding: .utf8) ?? ""
        XCTAssertFalse(json.contains("04AABBCCDDEE01")); XCTAssertFalse(json.contains("example.test"))
        XCTAssertTrue(held)
        reader.closed(owner, noCard: false)
        XCTAssertTrue(held, "a closed sheet is not proof of removal")
        reader.removed(owner)
        XCTAssertFalse(held)
        XCTAssertEqual(names(), ["sharedSunCapture"])
    }

    func testWrongCancelOldReaderAndReusedIdCannotEndAnotherEncounter() async throws {
        hello(); await start()
        let first = try XCTUnwrap(reader.owners.last)
        handler.handle(message("sharedSunCancel", ["version": 2, "op": "sharedSunCancel", "id": otherId]), reply: emitter)
        XCTAssertTrue(reader.stopped.isEmpty)
        reader.detect(first, tag); await settle(); reader.removed(first)
        await start(otherId)
        let second = try XCTUnwrap(reader.owners.last)
        XCTAssertNotEqual(first, second)
        reader.removed(first); reader.detect(first, tag); reader.closed(first, noCard: true)
        XCTAssertTrue(held)
        XCTAssertEqual(trust.sealCount, 1)
        handler.handle(message("sharedSunCapture", command()), reply: emitter)
        XCTAssertEqual(reader.owners.count, 2)
        reader.removed(second)
        XCTAssertFalse(held)
        XCTAssertEqual(names(), ["sharedSunCapture", "sharedSunCancelled"])
    }

    func testRevocationAndBadEnvelopeNeverEmitEvidence() async throws {
        hello(); await start()
        let owner = try XCTUnwrap(reader.owners.first)
        trust.current = false
        reader.detect(owner, tag); await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(held)
        reader.removed(owner)
        XCTAssertFalse(held)
    }

    func testQualificationRevocationCancelsAndRetainsTheReaderUntilRemoval() async throws {
        hello(); await start()
        let owner = try XCTUnwrap(reader.owners.first)
        trust.qualified = false
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(held)
        XCTAssertTrue(handler.features.isEmpty)
        reader.detect(owner, tag); await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        reader.removed(owner)
        XCTAssertFalse(held)
    }

    func testLiveOrStaleAuthorityNeverStartsTheReader() async {
        hello(); trust.mode = "live"; await start()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(reader.owners.isEmpty); XCTAssertFalse(held)
        trust.mode = "test"; trust.generation = 0
        await start(otherId)
        XCTAssertEqual(names(), ["sharedSunCancelled", "sharedSunCancelled"])
        XCTAssertTrue(reader.owners.isEmpty); XCTAssertFalse(held)
    }

    func testLongHandoverIntentStillBoundsTheNativeEncounter() async throws {
        hello(); surface = .holderAccount
        var body = command(action: "handover")
        var intent = try XCTUnwrap(body["intent"] as? [String: Any])
        intent["expiresAt"] = clock.nowMs + 300_000
        body["intent"] = intent
        handler.handle(message("sharedSunCapture", body), reply: emitter)
        await settle()
        let owner = try XCTUnwrap(reader.owners.first)
        XCTAssertEqual(clock.timers.last?.ms, 60_000)
        clock.timers.last?.fire()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(held)
        reader.removed(owner)
        XCTAssertFalse(held)
    }

    func testCancelTimeoutAndNavigationKeepOwnershipUntilRemoval() async throws {
        hello(); await start()
        let owner = try XCTUnwrap(reader.owners.first)
        handler.handle(message("sharedSunCancel", ["version": 2, "op": "sharedSunCancel", "id": id]), reply: emitter)
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(held); XCTAssertEqual(reader.stopped, [owner])
        clock.timers.forEach { $0.fire() }
        handler.pageStarted()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(held)
        reader.removed(owner)
        XCTAssertFalse(held)
    }

    func testWrongPassAndHistoryMoveCannotUseOrReceiveACapture() async throws {
        hello(); surface = .holderPass("other")
        handler.handle(message("sharedSunCapture", command(action: "handover")), reply: emitter)
        await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(reader.owners.isEmpty)
        surface = .scanner("/scan")
        await start(otherId)
        let owner = try XCTUnwrap(reader.owners.first)
        surface = .holderPass("other")
        reader.detect(owner, tag); await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        XCTAssertTrue(held)
        reader.removed(owner)
        XCTAssertFalse(held)
        XCTAssertEqual(names(), ["sharedSunCancelled"])
    }

    func testRenegotiationCannotReleaseOrEmitAnOldCapture() async throws {
        hello(); await start()
        let owner = try XCTUnwrap(reader.owners.first)
        handler.helloReceived(message("hello", ["features": []], version: 1))
        reader.detect(owner, tag); await settle()
        XCTAssertTrue(held)
        XCTAssertTrue(emitter.events.isEmpty)
        reader.removed(owner)
        XCTAssertFalse(held)
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testStrictCommandsAndCrossSurfaceIntent() async {
        hello()
        var invalid = command()
        var intent = invalid["intent"] as! [String: Any]
        intent["uid"] = "04010203040506"; invalid["intent"] = intent
        handler.handle(message("sharedSunCapture", invalid), reply: emitter)
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        handler.handle(message("sharedSunCapture", command(otherId, action: "handover")), reply: emitter)
        await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled", "sharedSunCancelled"])
        XCTAssertTrue(reader.owners.isEmpty)
    }

    func testBadEnvelopeAndInvalidTagAreRefusedWithoutRawOutput() async throws {
        hello(); trust.malformed = true; await start()
        let owner = try XCTUnwrap(reader.owners.first)
        reader.detect(owner, tag); await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled"])
        reader.removed(owner)
        await start(otherId)
        let next = try XCTUnwrap(reader.owners.last)
        reader.detect(next, TagReadResult(uid: "08010203", uidRandom: true, tech: "a", ndef: tag.ndef))
        await settle()
        XCTAssertEqual(names(), ["sharedSunCancelled", "sharedSunCancelled"])
        reader.removed(next)
    }
}
