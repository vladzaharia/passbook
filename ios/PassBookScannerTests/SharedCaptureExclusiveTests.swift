import XCTest
@testable import PassBookScanner

@MainActor
final class SharedCaptureExclusiveTests: XCTestCase {
    func testDeferredRearmWaitsForRemovalAndHonorsTheLatestStop() {
        let emitter = RecordingEmitter(), hardware = ScannerHardware(), state = BridgeState()
        let scan = ScanHandler(hardware: hardware, state: state, emitter: emitter)
        state.handshake.hello(version: 2, versions: [2], features: ["sharedSunCapture"])
        func message(_ op: String) -> BridgeMessage {
            BridgeMessage(op: op, version: 2, body: [:], ready: true, wireVersion: 2, inForeground: true)
        }
        scan.handle(message("stop"), reply: emitter)
        emitter.events.removeAll()
        let firstLease = UUID()
        XCTAssertTrue(SharedCaptureExclusive.acquire(firstLease))
        scan.sharedCaptureChanged(true); hardware.sharedCaptureActive = true
        scan.handle(message("start"), reply: emitter)
        XCTAssertFalse(scan.armed)
        hardware.onRead?("blocked", "wedge")
        XCTAssertTrue(emitter.events.isEmpty)
        hardware.sharedCaptureActive = false; SharedCaptureExclusive.release(firstLease); scan.sharedCaptureChanged(false)
        XCTAssertTrue(scan.armed)
        hardware.onRead?("allowed", "wedge")
        XCTAssertEqual(emitter.events.last?["value"] as? String, "allowed")
        scan.handle(message("stop"), reply: emitter)
        let secondLease = UUID()
        XCTAssertTrue(SharedCaptureExclusive.acquire(secondLease))
        scan.sharedCaptureChanged(true); hardware.sharedCaptureActive = true
        scan.handle(message("start"), reply: emitter)
        scan.handle(message("stop"), reply: emitter)
        hardware.sharedCaptureActive = false; SharedCaptureExclusive.release(secondLease); scan.sharedCaptureChanged(false)
        XCTAssertFalse(scan.armed)
        scan.teardown()
    }

    func testOtherWindowsCannotReadWhileTheGlobalLeaseIsHeld() {
        let emitter = RecordingEmitter(), hardware = ScannerHardware(), state = BridgeState()
        let scan = ScanHandler(hardware: hardware, state: state, emitter: emitter)
        state.handshake.hello(version: 2, versions: [2], features: ["sharedSunCapture"])
        let owner = UUID(), stale = UUID()
        XCTAssertTrue(SharedCaptureExclusive.acquire(owner))
        XCTAssertFalse(SharedCaptureExclusive.acquire(stale))
        SharedCaptureExclusive.release(stale)
        XCTAssertTrue(SharedCaptureExclusive.isHeld)
        scan.handle(BridgeMessage(op: "start", version: 2, body: [:], ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        hardware.onRead?("private", "wedge")
        XCTAssertFalse(scan.armed)
        XCTAssertTrue(emitter.events.isEmpty)
        SharedCaptureExclusive.release(owner)
        scan.handle(BridgeMessage(op: "start", version: 2, body: [:], ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        XCTAssertTrue(scan.armed)
        scan.teardown()
    }

    func testNavigationClearsDeferredRearm() {
        let emitter = RecordingEmitter(), hardware = ScannerHardware(), state = BridgeState()
        let scan = ScanHandler(hardware: hardware, state: state, emitter: emitter)
        state.handshake.hello(version: 2, versions: [2], features: ["sharedSunCapture"])
        let lease = UUID()
        XCTAssertTrue(SharedCaptureExclusive.acquire(lease))
        scan.sharedCaptureChanged(true); hardware.sharedCaptureActive = true
        scan.handle(BridgeMessage(op: "start", version: 2, body: [:], ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        scan.pageStarted()
        hardware.sharedCaptureActive = false; SharedCaptureExclusive.release(lease); scan.sharedCaptureChanged(false)
        XCTAssertFalse(scan.armed)
        scan.teardown()
    }

    func testOrdinaryScansAndNFCStayBlockedUntilRemoval() async throws {
        let emitter = RecordingEmitter(), hardware = ScannerHardware(), state = BridgeState(), clock = FakeClock()
        let trust = SharedTrustFake(), reader = SharedReaderFake()
        let scan = ScanHandler(hardware: hardware, state: state, emitter: emitter)
        state.handshake.hello(version: 2, versions: [2], features: ["sharedSunCapture"])
        let msg = BridgeMessage(op: "start", version: 2, body: [:], ready: true, wireVersion: 2, inForeground: true)
        scan.handle(msg, reply: emitter)
        var nfcStarts = 0
        hardware.startLegacyNFC = { nfcStarts += 1 }
        let handler = SharedCaptureHandler(emitter: emitter, clock: clock, trust: trust, reader: reader,
            surface: { .scanner("/scan") }, busy: { scan.isBusy || hardware.tagReading || hardware.readingNFC },
            onActive: { hardware.sharedCaptureActive = $0 })
        handler.helloReceived(BridgeMessage(op: "hello", version: 2, body: ["features": ["sharedSunCapture"]],
                                            ready: true, wireVersion: 2, inForeground: true))
        let id = "01900000-0000-7000-8000-000000000001"
        let body: [String: Any] = ["version": 2, "op": "sharedSunCapture", "id": id,
            "intent": ["idempotencyKey": "01900000-0000-7000-8000-000000000002", "actionId": "check_in",
                       "expiresAt": clock.nowMs + 30_000, "signature": String(repeating: "A", count: 43)]]
        handler.handle(BridgeMessage(op: "sharedSunCapture", version: 2, body: body, ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        for _ in 0..<80 { await Task.yield() }
        let owner = try XCTUnwrap(reader.owners.first)
        hardware.onRead?("private wedge", "wedge")
        scan.sendTagScan(id: "other", result: TagReadResult(uid: "04010203040506", uidRandom: false, tech: "a", ndef: nil))
        scan.handle(BridgeMessage(op: "nfcRead", version: 2, body: [:], ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        XCTAssertEqual(nfcStarts, 0)
        XCTAssertTrue(emitter.events.isEmpty)
        reader.closed(owner, noCard: false)
        XCTAssertTrue(hardware.sharedCaptureActive)
        reader.removed(owner)
        XCTAssertFalse(hardware.sharedCaptureActive)
        hardware.onRead?("normal", "wedge")
        XCTAssertEqual(emitter.events.last?["value"] as? String, "normal")
        scan.teardown()
    }
}
