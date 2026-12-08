import XCTest
@testable import PassBookScanner

/// The real handlers, built by the same factory as the app, with a fake emitter instead of a web view.
@MainActor
final class BridgeBehaviorTests: XCTestCase {
    private var emitter: RecordingEmitter!
    private var hardware: ScannerHardware!
    private var kit: BridgeKit!
    private var router: BridgeRouter { kit.router }

    override func setUp() async throws {
        emitter = RecordingEmitter()
        hardware = ScannerHardware()
        kit = BridgeFactory.make(hardware: hardware, state: BridgeState(), context: BridgeContext(emitter: emitter))
        kit.capabilities.pageIsTrusted = { true }
        kit.capabilities.pageIsScanner = { true }
        kit.capabilities.layout = { ["posture": "unknown", "division": NSNull()] }
    }

    private func hello(version: Int = 2, ack: Bool = true) {
        var request: [String: Any] = ["version": version, "op": "hello", "versions": [1, 2]]
        request["features"] = ack ? ["scanAck", "scanSettle"] : []
        router.dispatch(request)
    }

    private func send(_ op: String, _ fields: [String: Any] = [:], version: Int = 2) {
        router.dispatch(fields.merging(["version": version, "op": op]) { current, _ in current })
    }

    private func names() -> [String?] { emitter.events.map { $0["event"] as? String } }

    private func arm() {
        hello()
        send("start")
        emitter.events.removeAll()
    }

    // MARK: handshake

    func testHelloAnswersWithReadyAndTheFullCapabilitiesPayload() throws {
        hello()
        XCTAssertEqual(names(), ["ready"])
        let ready = try XCTUnwrap(emitter.events.first)
        XCTAssertEqual(ready["features"] as? [String], ["scanAck", "scanSettle", "nativeSignIn", "crashReports", "displays"])
        XCTAssertEqual(ready["ecp"] as? Bool, false)
        XCTAssertEqual(ready["diagnostics"] as? Bool, false)
        XCTAssertNotNil(ready["nfc"] as? Bool)
        XCTAssertNotNil(ready["appVersion"] as? String)
        let capabilities = try XCTUnwrap(ready["capabilities"] as? [String: Any])
        for key in ["platform", "appVersion", "camera", "keyboard", "nfc", "vas", "externalReader",
                    "customerDisplay", "haptics", "hardware", "layout"] {
            XCTAssertNotNil(capabilities[key], key)
        }
    }

    func testAHandlerRegisteredAfterCapabilitiesStillSeesHelloBeforeReady() {
        let late = RecordingHandler()
        var helloBeforeReady = false
        late.onHello = { [late] in _ = late }
        emitter.onEmit = { event in
            if event == "ready" { helloBeforeReady = late.hellos == 1 }
        }
        router.register(late)
        hello()
        XCTAssertTrue(helloBeforeReady)
    }

    func testNothingIsSentBeforeHelloAndARepeatHelloGetsReadyAgain() {
        send("start")
        XCTAssertTrue(emitter.events.isEmpty)
        hello()
        hello()
        XCTAssertEqual(names(), ["ready", "ready"])
    }

    func testPageStartResetsHandshakeScanStateAndTags() {
        arm()
        hardware.onRead?("abc", "wedge")
        XCTAssertTrue(kit.scan.isBusy)
        router.pageStarted()
        XCTAssertFalse(router.state.handshake.ready)
        XCTAssertFalse(kit.scan.armed)
        XCTAssertFalse(kit.scan.isBusy)
        XCTAssertFalse(hardware.tagsEnabled)
        XCTAssertEqual(kit.customerDisplay.status, .ready)
    }

    // MARK: scan gate

    func testAWedgeScanWithALineSeparatorIsRefused() {
        arm()
        hardware.onRead?("ab\u{2028}c", "wedge")
        hardware.onRead?("ab\u{2029}c", "wedge")
        XCTAssertFalse(kit.scan.isBusy)
        hardware.onRead?("abc", "wedge")
        XCTAssertTrue(kit.scan.isBusy)
    }

    func testAScanIsSentOnceAndTheNextWaitsForTheAck() throws {
        arm()
        hardware.onRead?("one", "wedge")
        hardware.onRead?("two", "wedge")
        XCTAssertEqual(names(), ["scan"])
        let first = try XCTUnwrap(emitter.events.first)
        XCTAssertEqual(first["value"] as? String, "one")
        send("scanAck", ["id": try XCTUnwrap(first["id"] as? String)])
        XCTAssertEqual(emitter.events.compactMap { $0["value"] as? String }, ["one", "two"])
    }

    func testWithoutScanAckOnlyAResultReleasesTheGate() throws {
        hello(ack: false)
        send("start")
        emitter.events.removeAll()
        hardware.onRead?("one", "wedge")
        hardware.onRead?("two", "wedge")
        let id = try XCTUnwrap(emitter.events.first?["id"] as? String)
        send("scanAck", ["id": id])
        XCTAssertEqual(emitter.events.count, 1)
        send("result", ["id": id, "outcome": "accepted"])
        XCTAssertEqual(emitter.events.compactMap { $0["value"] as? String }, ["one", "two"])
    }

    func testAResultWithAnUnknownOutcomeDoesNotRelease() throws {
        hello(ack: false)
        send("start")
        emitter.events.removeAll()
        hardware.onRead?("one", "wedge")
        hardware.onRead?("two", "wedge")
        let id = try XCTUnwrap(emitter.events.first?["id"] as? String)
        send("result", ["id": id, "outcome": "maybe"])
        XCTAssertEqual(emitter.events.count, 1)
    }

    func testTheSamePayloadTwiceInARowIsDroppedAndReadsBeforeStartAreCancelled() {
        hello()
        hardware.onRead?("early", "wedge")
        XCTAssertEqual(names(), ["ready", "cancelled"])
        send("start")
        emitter.events.removeAll()
        hardware.onRead?("same", "wedge")
        hardware.onRead?("same", "wedge")
        XCTAssertEqual(names(), ["scan"])
    }

    func testStopCancelsAndDisarms() {
        arm()
        hardware.onRead?("one", "wedge")
        send("stop")
        XCTAssertEqual(names().last, "cancelled")
        XCTAssertFalse(kit.scan.armed)
        XCTAssertFalse(kit.scan.isBusy)
    }

    func testControlCharactersInAScanAreRefused() {
        arm()
        hardware.onRead?("a\u{7}b", "wedge")
        XCTAssertTrue(emitter.events.isEmpty)
    }

    // MARK: nfc reads

    func testANonWedgeReadIsNotSentAsAScan() {
        arm()
        hardware.onRead?("x", "nfc")
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testAnNdefOnlyReadIsAnNfcTagScanOnV2() throws {
        arm()
        let record = TagRecordParser.Record(type: "url", value: "https://example.com/t")
        hardware.onTag?("t1", TagReadResult(uid: nil, uidRandom: false, tech: "unknown", ndef: record))
        let scan = try XCTUnwrap(emitter.events.first)
        XCTAssertEqual(scan["event"] as? String, "scan")
        XCTAssertEqual(scan["source"] as? String, "nfc-tag")
        XCTAssertEqual((scan["tag"] as? [String: Any])?["ndef"] as? [String: String], ["type": "url", "value": "https://example.com/t"])
    }

    func testAnNdefReadOnV1IsCancelled() {
        hello(version: 1)
        send("start", version: 1)
        emitter.events.removeAll()
        let record = TagRecordParser.Record(type: "url", value: "https://example.com/t")
        hardware.onTag?("t1", TagReadResult(uid: nil, uidRandom: false, tech: "unknown", ndef: record))
        XCTAssertEqual(names(), ["cancelled"])
    }

    // MARK: tagRead

    func testTagReadNeedsWireV2() {
        hello(version: 1)
        emitter.events.removeAll()
        send("tagRead", ["id": "t", "prompt": "Hold", "timeoutMs": 1000], version: 1)
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testInvalidTagReadsAreCancelled() {
        hello()
        emitter.events.removeAll()
        send("tagRead", ["id": "t", "prompt": "Hold"])
        send("tagRead", ["id": "t", "prompt": "Hold", "timeoutMs": 0])
        send("tagRead", ["id": "t", "prompt": "Hold", "timeoutMs": 60001])
        send("tagRead", ["id": "", "prompt": "Hold", "timeoutMs": 1000])
        send("tagRead", ["id": "t", "prompt": String(repeating: "x", count: 201), "timeoutMs": 1000])
        XCTAssertEqual(names(), Array(repeating: "cancelled", count: 5))
    }

    func testTagReadBeforeHelloIsIgnored() {
        send("tagRead", ["id": "t"])
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testTagReadWhileAScanIsInFlightSaysBusyWithItsId() {
        arm()
        hardware.onRead?("one", "wedge")
        emitter.events.removeAll()
        send("tagRead", ["id": "tag-1", "prompt": "Hold", "timeoutMs": 1000])
        XCTAssertEqual(names(), ["busy"])
        XCTAssertEqual(emitter.events.first?["id"] as? String, "tag-1")
    }

    func testTagReadWhileAnExternalWriteIsOpenSaysBusyWithItsId() {
        arm()
        for transport in [SessionTransport.usb, .bluetooth] {
            hardware.setExternalWriting(transport, true)
            send("tagRead", ["id": "tag-1", "prompt": "Hold", "timeoutMs": 1000])
            XCTAssertEqual(names(), ["busy"])
            XCTAssertEqual(emitter.events.first?["id"] as? String, "tag-1")
            hardware.setExternalWriting(transport, false)
            emitter.events.removeAll()
        }
    }

    func testTagReadWhileABuiltInSessionIsOpenSaysBusyWithItsId() {
        arm()
        hardware.tagSessionActive = true
        send("tagRead", ["id": "tag-1", "prompt": "Hold", "timeoutMs": 1000])
        XCTAssertEqual(names(), ["busy"])
        XCTAssertEqual(emitter.events.first?["id"] as? String, "tag-1")
    }

    func testTagReadOpensTheSheetOnlyOnARequestAndNeverBeforeOne() {
        nonisolated(unsafe) var opened: [String] = []
        hardware.nfcAvailable = { true }
        hardware.tagReadingAvailable = { true }
        hardware.startTagReader = { id, _, _ in opened.append(id) }
        arm()
        hardware.setNFCReading(false)
        hardware.onChange?()
        hardware.stop()
        hardware.start()
        XCTAssertTrue(opened.isEmpty)
        send("tagRead", ["id": "tag-1", "prompt": "Hold", "timeoutMs": 1000])
        XCTAssertEqual(opened, ["tag-1"])
        hardware.onCancelled?()
        hardware.onTag?("tag-1", TagReadResult(uid: nil, uidRandom: false, tech: "unknown", ndef: nil))
        XCTAssertEqual(opened, ["tag-1"])
    }

    func testTagsAreEnabledOnlyForWireV2() {
        hello(version: 1)
        XCTAssertFalse(hardware.tagsEnabled)
        hello(version: 2)
        XCTAssertTrue(hardware.tagsEnabled)
    }

    // MARK: nfcRead

    private func recordNFCStarts() -> (tag: () -> [(String, String, Int)], legacy: () -> Int) {
        nonisolated(unsafe) var tag: [(String, String, Int)] = []
        nonisolated(unsafe) var legacy = 0
        hardware.nfcAvailable = { true }
        hardware.tagReadingAvailable = { true }
        hardware.startTagReader = { tag.append(($0, $1, $2)) }
        hardware.startLegacyNFC = { legacy += 1 }
        return ({ tag }, { legacy })
    }

    func testNfcReadUsesTheTagReaderWhenTagReadingIsAvailable() {
        let starts = recordNFCStarts()
        arm()
        send("nfcRead")
        XCTAssertEqual(starts.tag().count, 1)
        XCTAssertFalse(starts.tag()[0].0.isEmpty)
        XCTAssertEqual(starts.legacy(), 0)
        hardware.onTag?(starts.tag()[0].0, TagReadResult(uid: "04AABB", uidRandom: false, tech: "iso14443", ndef: nil))
        XCTAssertEqual(names(), ["scan"])
        XCTAssertEqual(emitter.events.first?["id"] as? String, starts.tag()[0].0)
        let tag = emitter.events.first?["tag"] as? [String: Any]
        XCTAssertEqual(tag?["uid"] as? String, "04AABB")
        XCTAssertEqual(tag?["tech"] as? String, "iso14443")
    }

    func testNfcReadEndsCancelledWhileATagReadIsActive() {
        let starts = recordNFCStarts()
        arm()
        hardware.tagSessionActive = true
        send("nfcRead")
        XCTAssertEqual(names(), ["cancelled"])
        XCTAssertTrue(starts.tag().isEmpty)
    }

    func testNfcReadEndsCancelledWhileAnExternalWriteIsOpen() {
        for tagReading in [true, false] {
            let starts = recordNFCStarts()
            hardware.tagReadingAvailable = { tagReading }
            arm()
            hardware.setExternalWriting(.bluetooth, true)
            send("nfcRead")
            XCTAssertEqual(names(), ["cancelled"])
            XCTAssertTrue(starts.tag().isEmpty)
            XCTAssertEqual(starts.legacy(), 0)
            hardware.setExternalWriting(.bluetooth, false)
        }
    }

    func testNfcReadEndsCancelledWhileAScanIsInFlight() {
        let starts = recordNFCStarts()
        arm()
        hardware.onRead?("one", "wedge")
        emitter.events.removeAll()
        send("nfcRead")
        XCTAssertEqual(names(), ["cancelled"])
        XCTAssertTrue(starts.tag().isEmpty)
    }

    func testNfcReadUsesTheLegacySessionWhenTagReadingIsUnavailable() {
        let starts = recordNFCStarts()
        hardware.tagReadingAvailable = { false }
        arm()
        send("nfcRead")
        XCTAssertEqual(starts.legacy(), 1)
        XCTAssertTrue(starts.tag().isEmpty)
    }

    func testNfcReadOnWireV1UsesTheLegacySessionAndEndsCancelled() {
        let starts = recordNFCStarts()
        hello(version: 1)
        send("start", version: 1)
        emitter.events.removeAll()
        send("nfcRead", version: 1)
        XCTAssertEqual(starts.legacy(), 1)
        XCTAssertTrue(starts.tag().isEmpty)
        hardware.onTag?("x", TagReadResult(uid: nil, uidRandom: false, tech: "unknown", ndef: nil))
        XCTAssertEqual(names(), ["cancelled"])
    }

    // MARK: customer display

    func testCustomerStatusIsIgnoredWhileNotArmedOrWithoutADisplay() {
        hello()
        send("customerStatus", ["status": "accepted"])
        XCTAssertEqual(kit.customerDisplay.status, .ready)
        send("start")
        send("customerStatus", ["status": "accepted"])
        XCTAssertEqual(kit.customerDisplay.status, .ready, "no display is available in the simulator")
    }

    func testCustomerBrandingNeedsAHelloAndAValidPayload() {
        send("customerBranding", ["branding": ["name": "x"]])
        hello()
        send("customerBranding", ["branding": "nope"])
        XCTAssertEqual(kit.customerDisplay.status, .ready)
    }

    private func brandingBody(_ extra: [String: Any]) -> [String: Any] {
        var body: [String: Any] = ["branding": ["name": "Gym", "accent": NSNull(), "logoSha": NSNull()]]
        body.merge(extra) { $1 }
        return body
    }

    func testCustomerBrandingStoresAValidTimeZoneOnTheModelAndPayload() {
        hello()
        send("customerBranding", brandingBody(["timeZone": "America/Los_Angeles"]))
        XCTAssertEqual(kit.customerDisplay.model.timeZone, "America/Los_Angeles")
        XCTAssertEqual(kit.customerDisplay.model.bridgePayload["timeZone"] as? String, "America/Los_Angeles")
        XCTAssertTrue(CustomerDisplayModel.bridgeScript.contains("timeZone: null,"))
    }

    func testAnInvalidTimeZoneDropsOnlyTheFieldAndBrandingStillApplies() {
        hello()
        send("customerBranding", brandingBody(["timeZone": "America/Los_Angeles"]))
        for bad: Any in [String(repeating: "a", count: 65), "../x", 5, "", "1/x", "A//B"] {
            send("customerBranding", brandingBody(["timeZone": bad]))
            XCTAssertNil(kit.customerDisplay.model.timeZone, "\(bad)")
            XCTAssertNil(kit.customerDisplay.model.bridgePayload["timeZone"])
            XCTAssertEqual(kit.customerDisplay.model.branding.name, "Gym")
        }
        send("customerBranding", brandingBody(["timeZone": "UTC"]))
        send("customerBranding", brandingBody([:]))
        XCTAssertNil(kit.customerDisplay.model.timeZone, "absent clears the stored zone")
        XCTAssertEqual(String(repeating: "a", count: 64), CustomerDisplayModel.timeZone(in: ["timeZone": String(repeating: "a", count: 64)]))
    }

    func testAFourthBrandingKeyStillDropsTheWholeOp() {
        hello()
        var body = brandingBody(["timeZone": "UTC"])
        body["branding"] = ["name": "Other", "accent": NSNull(), "logoSha": NSNull(), "extra": 1]
        send("customerBranding", body)
        XCTAssertEqual(kit.customerDisplay.model.branding.name, "PassBook")
        XCTAssertNil(kit.customerDisplay.model.timeZone)
    }

    func testAStatusExpiresBackToReadyAndALaterStatusCancelsTheExpiry() async throws {
        kit.customerDisplay.setStatus(.accepted, expiresAfter: .milliseconds(40))
        XCTAssertEqual(kit.customerDisplay.status, .accepted)
        for _ in 0..<100 where kit.customerDisplay.status != .ready { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(kit.customerDisplay.status, .ready)

        kit.customerDisplay.setStatus(.rejected, expiresAfter: .milliseconds(40))
        kit.customerDisplay.setStatus(.checking)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(kit.customerDisplay.status, .checking)
    }

    func testStopFallsBackToReadyOnTheCustomerDisplay() {
        arm()
        kit.customerDisplay.setStatus(.checking)
        send("stop")
        XCTAssertEqual(kit.customerDisplay.status, .ready)
    }

    // MARK: ops nobody claims

    func testUnknownOpsAndSettleNoOpsGetNoReply() {
        arm()
        for op in ["openSettings", "lockTask", "revise", "dropped", "nope"] { send(op, ["id": "x"]) }
        XCTAssertTrue(emitter.events.isEmpty)
    }
}
