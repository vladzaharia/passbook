import XCTest
import WebKit
@testable import PassBookScanner

@MainActor
private final class MutableCaptureFeature: BridgeHandler {
    let ops: Set<String> = []
    var qualified = true
    var features: [String] { qualified ? ["sharedSunCapture"] : [] }
    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {}
}

final class SharedCaptureContractTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("test/vectors/shared-sun-capture.json"))) as? [String: Any])
    }

    func testSharedCommandVectorsAreStrict() throws {
        let data = try vectors()
        let valid = try XCTUnwrap(data["valid"] as? [[String: Any]])
        let invalid = try XCTUnwrap(data["invalid"] as? [[String: Any]])
        let now = 1_799_999_999_000
        for item in valid where item["op"] != nil { XCTAssertNotNil(SharedCaptureCommand.parse(item, now: now)) }
        for item in invalid where item["op"] != nil { XCTAssertNil(SharedCaptureCommand.parse(item, now: now)) }
        var booleanVersion = valid[0]; booleanVersion["version"] = true
        XCTAssertNil(SharedCaptureCommand.parse(booleanVersion, now: now))
        var extra = valid[1]; extra["uid"] = "private"
        XCTAssertNil(SharedCaptureCommand.parse(extra, now: now))
        var same = valid[0]
        var sameIntent = try XCTUnwrap(same["intent"] as? [String: Any])
        sameIntent["idempotencyKey"] = same["id"]
        same["intent"] = sameIntent
        XCTAssertNil(SharedCaptureCommand.parse(same, now: now))
        XCTAssertNil(SharedCaptureCommand.parse(valid[0], now: 1_800_000_000_000))
        XCTAssertNil(SharedCaptureCommand.parse(valid[0], now: 1_799_999_600_000))
    }

    func testSealedResultHasOnlyTheExactCanonicalFields() throws {
        let intent = SharedCaptureIntent(idempotencyKey: "key", actionId: "check_in", expiresAt: 2_000, signature: "signature")
        let lease = SharedReaderLease(mode: "test", orgId: "org", scannerId: "scanner", sessionId: "site",
            actorDigest: String(repeating: "a", count: 64), readerId: "reader", holderPassId: nil, readerGeneration: 2,
            writerGeneration: 3, issuerPin: String(repeating: "A", count: 43), intent: intent, expiresAt: 2_000)
        let envelope = SharedReaderEnvelope(readerId: "reader", readerGeneration: 2,
            ephemeral: Data(repeating: 0, count: 65).base64URL, iv: Data(repeating: 1, count: 12).base64URL,
            ciphertext: Data(repeating: 2, count: 18).base64URL, signature: Data(repeating: 3, count: 64).base64URL)
        let wire = try XCTUnwrap(envelope.wire(for: lease))
        XCTAssertEqual(Set(wire.keys), ["version", "readerId", "readerGeneration", "ephemeral", "iv", "ciphertext", "signature"])
        let bad = SharedReaderEnvelope(readerId: "reader", readerGeneration: 2, ephemeral: envelope.ephemeral,
            iv: envelope.iv, ciphertext: envelope.ciphertext, signature: String(repeating: "D", count: 86))
        XCTAssertNil(bad.wire(for: lease))
    }

    func testOnlyTheScanAndHolderPathsCanUseTheBridge() {
        let yes = ["/scan", "/scan/entry", "/account", "/passes/123"]
        let no = ["/admin", "/login", "/accounting", "/account/profile", "/passes-other", "/passes/123/extra", "/passes/%31%32%33"]
        for path in yes {
            let url = URL(string: "https://passbook.mobile\(path)")!
            XCTAssertTrue(NavigationPolicy.trustsPage(url, name: "sharedSunCapture", debugOrigin: nil), path)
            XCTAssertTrue(NavigationPolicy.trustsPage(url, name: "sharedSunCancelled", debugOrigin: nil), path)
        }
        for path in no {
            let url = URL(string: "https://passbook.mobile\(path)")!
            XCTAssertFalse(NavigationPolicy.trustsPage(url, name: "sharedSunCapture", debugOrigin: nil), path)
        }
        XCTAssertFalse(NavigationPolicy.trustsPage(URL(string: "https://other.example/account"), name: "sharedSunCapture", debugOrigin: nil))
        let local = URL(string: "http://127.0.0.1:3000/account")!
        XCTAssertNil(SharedCapturePaths.surface(recorded: "/account", current: local))
    }

    func testHolderLeaseMatchesOnlyItsRecordedPassAndAccount() {
        let intent = SharedCaptureIntent(idempotencyKey: "key", actionId: "handover", expiresAt: 2_000, signature: "sig")
        let lease = SharedReaderLease(mode: "test", orgId: "org", scannerId: "scanner", sessionId: "site",
            actorDigest: String(repeating: "a", count: 64), readerId: "reader", holderPassId: "pass_1",
            readerGeneration: 2, writerGeneration: 3, issuerPin: String(repeating: "A", count: 43), intent: intent, expiresAt: 2_000)
        XCTAssertTrue(lease.valid(for: intent, surface: .holderAccount, now: 1_000))
        XCTAssertTrue(lease.valid(for: intent, surface: .holderPass("pass_1"), now: 1_000))
        XCTAssertFalse(lease.valid(for: intent, surface: .holderPass("other"), now: 1_000))
        XCTAssertFalse(lease.valid(for: intent, surface: .scanner("/scan"), now: 1_000))
        let url = URL(string: "https://passbook.mobile/passes/pass_1")!
        XCTAssertEqual(SharedCapturePaths.surface(recorded: "/passes/pass_1", current: url), .holderPass("pass_1"))
        XCTAssertNil(SharedCapturePaths.surface(recorded: "/account", current: url))
    }

    @MainActor
    func testHistoryMoveInvalidatesTheRecordedDocumentEvenWhenItMovesBack() {
        let context = BridgeContext(emitter: RecordingEmitter())
        context.mainDocumentPath = "/account"
        context.observeDocumentPath("/passes/pass_1")
        XCTAssertNil(context.mainDocumentPath)
        context.observeDocumentPath("/account")
        XCTAssertNil(context.mainDocumentPath)
    }

    @MainActor
    func testServerRedirectInvalidatesTheRecordedDocument() {
        let emitter = RecordingEmitter()
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        let hardware = ScannerHardware()
        let load = LoadStateController(reload: {})
        let camera = CameraPermissionController(hardware: hardware, isPageTrusted: { true }, reload: {})
        let delegate = ScannerNavigationDelegate(router: router, load: load, camera: camera,
            scanURL: { URL(string: "https://passbook.mobile/scan")! }, pageFinished: {})
        router.context.mainDocumentPath = "/account"
        delegate.webView(WKWebView(), didReceiveServerRedirectForProvisionalNavigation: nil)
        XCTAssertNil(router.context.mainDocumentPath)
    }

    @MainActor
    func testHolderFeatureRevocationProducesOnlyAnEmptyHardwareSnapshot() {
        let emitter = RecordingEmitter(), state = BridgeState(), hardware = ScannerHardware()
        let router = BridgeRouter(state: state, emitter: emitter)
        let feature = MutableCaptureFeature()
        let capabilities = CapabilitiesHandler(hardware: hardware, state: state, emitter: emitter)
        capabilities.router = router
        capabilities.pageIsTrusted = { true }
        capabilities.pageIsScanner = { false }
        capabilities.holderCanReceiveChanges = { true }
        router.register(feature); router.register(capabilities)
        router.dispatch(["version": 2, "op": "hello", "versions": [2], "features": ["sharedSunCapture"]])
        XCTAssertEqual(emitter.events.last?["event"] as? String, "ready")
        XCTAssertEqual(emitter.events.last?["features"] as? [String], ["sharedSunCapture"])
        feature.qualified = false
        capabilities.refresh()
        XCTAssertEqual(emitter.events.last?["event"] as? String, "capabilities")
        XCTAssertEqual(emitter.events.last?["features"] as? [String], [])
        XCTAssertEqual((emitter.events.last?["capabilities"] as? [String: String])?.count, 0)
    }

    func testPrivateCaptureIsUnavailableOnLockedDisplays() {
        for type in DeviceType.allCases {
            let profile = DeviceModeProfile.profile(for: type)
            let staff = type == .scanner || type == .operator
            XCTAssertEqual(profile.allows(op: "sharedSunCapture", body: ["intent": [:]]), staff, type.rawValue)
            XCTAssertEqual(profile.allows(op: "sharedSunCancel", body: [:]), staff, type.rawValue)
        }
    }
}
