import XCTest
@testable import PassBookScanner

@MainActor
private final class FakeSurface: DisplaySurface {
    var size: CGSize
    private(set) var shown: [URL] = []
    private(set) var posts: [String] = []
    private(set) var clears = 0
    var onFailed: (() -> Void)?
    private(set) var relays: [(property: String, value: String, message: String)] = []
    init(_ size: CGSize) { self.size = size }
    func show(url: URL) { shown.append(url) }
    func post(_ json: String) { posts.append(json) }
    func clear() { clears += 1 }
    func relay(property: String, value: String, message: String) { relays.append((property, value, message)) }
}

@MainActor
private final class FakeSource: DisplaySource {
    var deviceKind = "phone"
    var coverSize: CGSize?
    var coverOffered = true
    var surfaces: [SecondaryRegion: DisplaySurface] = [:]
    private var observers: [() -> Void] = []

    func observe(_ observer: @escaping () -> Void) { observers.append(observer) }

    func connect(_ region: SecondaryRegion, _ surface: DisplaySurface) {
        surfaces[region] = surface
        observers.forEach { $0() }
    }

    func disconnect(_ region: SecondaryRegion) {
        surfaces[region] = nil
        observers.forEach { $0() }
    }

    func resize(_ region: SecondaryRegion, to size: CGSize) {
        (surfaces[region] as? FakeSurface)?.size = size
        observers.forEach { $0() }
    }
}

@MainActor
final class DisplayArrangementTests: XCTestCase {
    private var source: FakeSource!
    private var emitter: RecordingEmitter!
    private var state: BridgeState!
    private var router: BridgeRouter!
    private var roles: SceneRoles!
    private var legacy: CustomerDisplayModel!

    override func setUp() async throws {
        source = FakeSource()
        emitter = RecordingEmitter()
        state = BridgeState()
        router = BridgeRouter(state: state, emitter: emitter)
        legacy = CustomerDisplayModel()
        roles = SceneRoles(source: source, state: state, emitter: emitter, legacy: legacy, mainSize: { CGSize(width: 669, height: 900) })
        roles.origin = { URL(string: "https://passbook.mobile")! }
        router.register(roles)
    }

    private func hello(features: [String] = ["displays"]) {
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": features])
    }

    private func send(_ op: String, _ fields: [String: Any]) {
        router.dispatch(fields.merging(["version": 2, "op": op]) { current, _ in current })
    }

    private func displaysEvents() -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == "displays" } }
    private func results() -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == "displaysResult" } }
    private func regions(_ event: [String: Any]) -> [[String: Any]] { event["regions"] as? [[String: Any]] ?? [] }

    // MARK: region listing

    func testNoSecondaryScreensListsOnlyMain() throws {
        hello()
        let event = try XCTUnwrap(displaysEvents().last)
        XCTAssertEqual(event["deviceKind"] as? String, "phone")
        let list = regions(event)
        XCTAssertEqual(list.count, 1)
        XCTAssertEqual(list[0]["id"] as? String, "main")
        XCTAssertEqual(list[0]["width"] as? Int, 669)
        XCTAssertEqual(list[0]["height"] as? Int, 900)
        XCTAssertEqual(list[0]["available"] as? Bool, true)
    }

    func testNothingIsSentUnlessTheHelloListedDisplays() {
        hello(features: ["scanAck"])
        send("assignDisplays", ["id": "n", "assign": [:]])
        XCTAssertTrue(displaysEvents().isEmpty)
        XCTAssertTrue(results().isEmpty)
    }

    func testNothingIsSentBeforeHello() {
        source.connect(.external, FakeSurface(CGSize(width: 1920, height: 1080)))
        XCTAssertTrue(displaysEvents().isEmpty)
    }

    func testExternalConnectedAndRemovedSendsAnEventEach() throws {
        hello()
        source.deviceKind = "tablet"
        source.connect(.external, FakeSurface(CGSize(width: 1920, height: 1080)))
        let connected = regions(try XCTUnwrap(displaysEvents().last))
        XCTAssertEqual(connected.map { $0["id"] as? String }, ["main", "external"])
        XCTAssertEqual(connected[1]["kind"] as? String, "external")
        XCTAssertEqual(connected[1]["width"] as? Int, 1920)
        source.disconnect(.external)
        XCTAssertEqual(regions(try XCTUnwrap(displaysEvents().last)).map { $0["id"] as? String }, ["main"])
        XCTAssertEqual(displaysEvents().count, 3)
    }

    func testASizeChangeOnTheExternalDisplaySendsAnEvent() throws {
        hello()
        source.connect(.external, FakeSurface(CGSize(width: 1920, height: 1080)))
        let before = displaysEvents().count
        source.resize(.external, to: CGSize(width: 1280, height: 720))
        XCTAssertEqual(displaysEvents().count, before + 1)
        let external = try XCTUnwrap(regions(try XCTUnwrap(displaysEvents().last)).first { $0["id"] as? String == "external" })
        XCTAssertEqual(external["width"] as? Int, 1280)
    }

    func testASecondObserverDoesNotReplaceTheFirst() {
        hello()
        var extra = 0
        source.observe { extra += 1 }
        let before = displaysEvents().count
        source.connect(.external, FakeSurface(CGSize(width: 800, height: 600)))
        XCTAssertEqual(displaysEvents().count, before + 1, "the roles handler still hears it")
        XCTAssertEqual(extra, 1)
        let host = SecondaryDisplayHosts()
        var calls = [0, 0]
        host.observe { calls[0] += 1 }
        host.observe { calls[1] += 1 }
        host.changed()
        XCTAssertEqual(calls, [1, 1])
    }

    func testIdenticalStateIsNotSentTwice() {
        hello()
        roles.refresh()
        roles.refresh()
        XCTAssertEqual(displaysEvents().count, 1)
    }

    func testDuoOuterIsListedPendingUntilTheCoverSceneConnects() throws {
        source.deviceKind = "foldable"
        source.coverSize = CGSize(width: 466, height: 678)
        hello()
        var outer = try XCTUnwrap(regions(try XCTUnwrap(displaysEvents().last)).first { $0["id"] as? String == "outer" })
        XCTAssertEqual(outer["kind"] as? String, "cover")
        XCTAssertEqual(outer["available"] as? Bool, false)
        XCTAssertEqual(outer["reason"] as? String, "needsCamera")
        XCTAssertEqual(outer["width"] as? Int, 466)
        source.connect(.outer, FakeSurface(CGSize(width: 460, height: 670)))
        outer = try XCTUnwrap(regions(try XCTUnwrap(displaysEvents().last)).first { $0["id"] as? String == "outer" })
        XCTAssertEqual(outer["available"] as? Bool, true)
        XCTAssertNil(outer["reason"])
        XCTAssertEqual(outer["width"] as? Int, 460)
    }

    func testCoverWithoutTheAccessoryApiIsNotOffered() throws {
        source.deviceKind = "foldable"
        source.coverSize = CGSize(width: 466, height: 678)
        source.coverOffered = false
        hello()
        let outer = try XCTUnwrap(regions(try XCTUnwrap(displaysEvents().last)).first { $0["id"] as? String == "outer" })
        XCTAssertEqual(outer["reason"] as? String, "notOffered")
    }

    func testDeviceProfileKnowsTheDuo() {
        XCTAssertEqual(DeviceProfile.coverSize(machine: "iPhone19,4"), CGSize(width: 466, height: 678))
        XCTAssertNil(DeviceProfile.coverSize(machine: "iPhone18,1"))
    }

    // MARK: assignment

    func testCustomerOnExternalOpensTheRolePageAndAnswersOk() throws {
        hello()
        let surface = FakeSurface(CGSize(width: 1920, height: 1080))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "a1", "assign": ["external": "customer"]])
        XCTAssertEqual(surface.shown.map(\.absoluteString), ["https://passbook.mobile/scan?display-role=customer&region=external"])
        let result = try XCTUnwrap(results().last)
        XCTAssertEqual(result["id"] as? String, "a1")
        XCTAssertEqual(result["ok"] as? Bool, true)
        XCTAssertNil(result["code"])
    }

    func testInteractiveRolesAreRefusedAndNothingOpens() throws {
        hello()
        let surface = FakeSurface(CGSize(width: 1920, height: 1080))
        source.connect(.external, surface)
        for role in ["scanner", "operator", "auto", "monitor"] {
            send("assignDisplays", ["id": role, "assign": ["external": role]])
            let result = try XCTUnwrap(results().last)
            XCTAssertEqual(result["ok"] as? Bool, false, role)
            XCTAssertEqual(result["code"] as? String, "UNSUPPORTED_ROLE", role)
        }
        XCTAssertTrue(surface.shown.isEmpty)
    }

    func testAMissingRegionIsReportedNotDropped() throws {
        hello()
        send("assignDisplays", ["id": "x", "assign": ["external": "customer"]])
        XCTAssertEqual(results().last?["code"] as? String, "REGION_UNAVAILABLE")
        send("assignDisplays", ["id": "y", "assign": ["outer": "customer"]])
        XCTAssertEqual(results().last?["code"] as? String, "REGION_UNAVAILABLE")
    }

    func testMainAndUnknownRegionKeysAreUnsupported() {
        hello()
        send("assignDisplays", ["id": "m", "assign": ["main": "customer"]])
        XCTAssertEqual(results().last?["code"] as? String, "UNSUPPORTED")
        send("assignDisplays", ["id": "n", "assign": "customer"])
        XCTAssertEqual(results().last?["code"] as? String, "UNSUPPORTED")
    }

    func testRefusalCodesFollowShapeThenRoleThenAvailability() {
        hello()
        for _ in 0..<20 {
            send("assignDisplays", ["id": "a", "assign": ["outer": "scanner", "bogus": "off"]])
            XCTAssertEqual(results().last?["code"] as? String, "UNSUPPORTED")
            send("assignDisplays", ["id": "b", "assign": ["outer": "customer", "external": "operator"]])
            XCTAssertEqual(results().last?["code"] as? String, "UNSUPPORTED_ROLE")
            send("assignDisplays", ["id": "c", "assign": ["external": 3, "outer": "operator"]])
            XCTAssertEqual(results().last?["code"] as? String, "UNSUPPORTED")
        }
    }

    func testARefusedMapAppliesNothing() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "z", "assign": ["external": "customer", "outer": "operator"]])
        XCTAssertEqual(results().last?["ok"] as? Bool, false)
        XCTAssertTrue(surface.shown.isEmpty)
    }

    func testOuterAssignedWhilePendingOpensWhenTheCoverSceneConnects() {
        source.deviceKind = "foldable"
        source.coverSize = CGSize(width: 466, height: 678)
        hello()
        send("assignDisplays", ["id": "p", "assign": ["outer": "customer"]])
        XCTAssertEqual(results().last?["ok"] as? Bool, true)
        let surface = FakeSurface(CGSize(width: 466, height: 678))
        source.connect(.outer, surface)
        XCTAssertEqual(surface.shown.map(\.absoluteString), ["https://passbook.mobile/scan?display-role=customer&region=outer"])
    }

    func testBlankMessageIdIsIgnored() {
        hello()
        send("assignDisplays", ["id": "", "assign": [:]])
        XCTAssertTrue(results().isEmpty)
    }

    func testOpsBeforeHelloAreIgnored() {
        source.connect(.external, FakeSurface(CGSize(width: 800, height: 600)))
        send("assignDisplays", ["id": "e", "assign": ["external": "customer"]])
        XCTAssertTrue(results().isEmpty)
    }

    // MARK: displayPost

    func testDisplayPostReachesOnlyTheNamedRegion() throws {
        source.deviceKind = "foldable"
        source.coverSize = CGSize(width: 466, height: 678)
        hello()
        let outer = FakeSurface(CGSize(width: 466, height: 678))
        let external = FakeSurface(CGSize(width: 1920, height: 1080))
        source.connect(.outer, outer)
        source.connect(.external, external)
        send("assignDisplays", ["id": "b", "assign": ["outer": "customer", "external": "customer"]])
        send("displayPost", ["region": "external", "message": ["status": "accepted", "n": 1]])
        XCTAssertTrue(outer.posts.isEmpty)
        let json = try XCTUnwrap(external.posts.first)
        let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(decoded["status"] as? String, "accepted")
        send("displayPost", ["region": "outer", "message": "hi"])
        XCTAssertEqual(outer.posts, ["\"hi\""])
        XCTAssertEqual(external.posts.count, 1)
    }

    func testDisplayPostWithoutARolePageOrWithBadInputIsDropped() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("displayPost", ["region": "external", "message": ["a": 1]])
        XCTAssertTrue(surface.posts.isEmpty, "no role page yet")
        send("assignDisplays", ["id": "c", "assign": ["external": "customer"]])
        send("displayPost", ["region": "main", "message": ["a": 1]])
        send("displayPost", ["region": "external"])
        send("displayPost", ["region": "external", "message": NSNull()])
        send("displayPost", ["region": "external", "message": String(repeating: "x", count: 17000)])
        XCTAssertTrue(surface.posts.isEmpty)
        send("displayPost", ["region": "external", "message": String(repeating: "x", count: 8000)])
        XCTAssertEqual(surface.posts.count, 1)
    }

    func testPostLimitCountsUtf8BytesWithoutSlashEscaping() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "k", "assign": ["external": "customer"]])
        // A JSON string of n characters is n + 2 bytes. 16382 slashes fit exactly; `\/` escaping would double them.
        send("displayPost", ["region": "external", "message": String(repeating: "/", count: 16382)])
        XCTAssertEqual(surface.posts.count, 1)
        XCTAssertEqual(surface.posts[0].utf8.count, 16384)
        XCTAssertFalse(surface.posts[0].contains("\\"))
        send("displayPost", ["region": "external", "message": String(repeating: "/", count: 16383)])
        XCTAssertEqual(surface.posts.count, 1, "16385 bytes is over")
        // Multibyte: each é is two bytes.
        send("displayPost", ["region": "external", "message": String(repeating: "é", count: 8191)])
        XCTAssertEqual(surface.posts.count, 2)
        XCTAssertEqual(surface.posts[1].utf8.count, 16384)
        send("displayPost", ["region": "external", "message": String(repeating: "é", count: 8192)])
        XCTAssertEqual(surface.posts.count, 2)
    }

    // MARK: teardown

    func testRoleOffClearsTheSurface() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "d", "assign": ["external": "customer"]])
        send("assignDisplays", ["id": "e", "assign": ["external": "off"]])
        XCTAssertEqual(surface.clears, 1)
        send("displayPost", ["region": "external", "message": "late"])
        XCTAssertTrue(surface.posts.isEmpty)
    }

    func testAnOmittedRegionGoesOff() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "f", "assign": ["external": "customer"]])
        send("assignDisplays", ["id": "g", "assign": [:]])
        XCTAssertEqual(surface.clears, 1)
    }

    func testDisconnectDropsTheRoleAndReconnectStaysBlack() {
        hello()
        let first = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, first)
        send("assignDisplays", ["id": "h", "assign": ["external": "customer"]])
        source.disconnect(.external)
        let second = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, second)
        XCTAssertTrue(second.shown.isEmpty, "the page assigns again from the displays event")
    }

    func testPageTeardownClearsEverySecondarySurfaceAndLeavesMainAlone() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "i", "assign": ["external": "customer"]])
        roles.teardown()
        XCTAssertEqual(surface.clears, 1)
    }

    func testMainReloadClosesRolePagesForgetsRolesAndResendsDisplays() throws {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "r", "assign": ["external": "customer"]])
        let before = displaysEvents().count
        router.pageStarted()
        XCTAssertEqual(surface.clears, 1)
        send("displayPost", ["region": "external", "message": "late"])
        XCTAssertTrue(surface.posts.isEmpty)
        hello()
        XCTAssertEqual(displaysEvents().count, before + 1, "displays goes out again after the new hello")
        source.disconnect(.external)
        source.connect(.external, surface)
        XCTAssertEqual(surface.shown.count, 1, "the old wish is gone: nothing reopens")
    }

    func testMainWebContentCrashClosesRolePages() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "r", "assign": ["external": "customer"]])
        router.webContentTerminated()
        XCTAssertEqual(surface.clears, 1)
    }

    // MARK: legacy customerStatus / customerBranding

    private func openExternal() -> FakeSurface {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "l", "assign": ["external": "customer"]])
        return surface
    }

    func testARolePageStartsWithTheCurrentLegacyStatusAndBranding() {
        legacy.status = .accepted
        legacy.branding = CustomerDisplayBranding(name: "Gym", accent: "#112233", logoSha: nil)
        let surface = openExternal()
        XCTAssertEqual(surface.relays.map(\.property), ["status", "branding"])
        XCTAssertEqual(surface.relays[0].value, "\"accepted\"")
        XCTAssertEqual(surface.relays[0].message, "{\"op\":\"customerStatus\",\"status\":\"accepted\"}")
        XCTAssertTrue(surface.relays[1].message.contains("\"op\":\"customerBranding\""))
        XCTAssertTrue(surface.relays[1].message.contains("\"name\":\"Gym\""))
    }

    func testLegacyStatusAndBrandingChangesReachAShownRolePage() {
        let surface = openExternal()
        let base = surface.relays.count
        legacy.status = .rejected
        XCTAssertEqual(surface.relays.count, base + 1)
        XCTAssertEqual(surface.relays.last?.property, "status")
        legacy.sound = true
        XCTAssertEqual(surface.relays.count, base + 1, "sound rides with the branding message")
        legacy.branding = CustomerDisplayBranding(name: "Pool", accent: nil, logoSha: nil)
        XCTAssertEqual(surface.relays.last?.property, "branding")
        XCTAssertTrue(surface.relays.last?.message.contains("\"sound\":true") == true)
    }

    func testRelayedBrandingCarriesTimeZoneAtTheTopLevelAndBrandingKeepsThreeKeys() throws {
        let surface = openExternal()
        legacy.timeZone = "Europe/Paris"
        legacy.branding = CustomerDisplayBranding(name: "Pool", accent: nil, logoSha: nil)
        let message = try XCTUnwrap(surface.relays.last?.message)
        let op = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(message.utf8)) as? [String: Any])
        XCTAssertEqual(op["timeZone"] as? String, "Europe/Paris")
        XCTAssertEqual(Set(try XCTUnwrap(op["branding"] as? [String: Any]).keys), ["name", "accent", "logoSha"])
        legacy.timeZone = nil
        legacy.branding = CustomerDisplayBranding(name: "Pool", accent: nil, logoSha: nil)
        XCTAssertFalse(surface.relays.last?.message.contains("timeZone") == true)
    }

    func testLegacyChangesAreNotSentToAClosedRegion() {
        let surface = openExternal()
        send("assignDisplays", ["id": "o", "assign": [:]])
        let base = surface.relays.count
        legacy.status = .failed
        XCTAssertEqual(surface.relays.count, base)
    }

    func testARolePageThatKeepsCrashingIsClosedAndForgotten() {
        hello()
        let surface = FakeSurface(CGSize(width: 800, height: 600))
        source.connect(.external, surface)
        send("assignDisplays", ["id": "c", "assign": ["external": "customer"]])
        surface.onFailed?()
        XCTAssertEqual(surface.clears, 1)
        source.disconnect(.external)
        source.connect(.external, surface)
        XCTAssertEqual(surface.shown.count, 1, "the wish is gone: nothing reopens until the page assigns again")
        send("assignDisplays", ["id": "d", "assign": ["external": "customer"]])
        XCTAssertEqual(surface.shown.count, 2)
    }

    func testTheHandlerClaimsOnlyTheDisplayOpsAndNoMainRegionBridge() {
        XCTAssertEqual(roles.ops, ["assignDisplays", "displayPost"])
        XCTAssertEqual(roles.features, ["displays"])
    }
}
