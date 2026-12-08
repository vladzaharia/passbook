import XCTest
import WebKit
@testable import PassBookScanner

// MARK: fakes

private final class FakeStore: DeviceModeStoring {
    var identity: LockedIdentity?
    init(_ identity: LockedIdentity? = nil) { self.identity = identity }
}

@MainActor
private final class FakeReader: ModeReading {
    var next: ModeRead
    private(set) var reads = 0
    init(_ next: ModeRead = .failed(.readFailed)) { self.next = next }
    var gate = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    func open() { gate = false; waiting.forEach { $0.resume() }; waiting = [] }
    func read() async -> ModeRead {
        reads += 1
        if gate { await withCheckedContinuation { waiting.append($0) } }
        return next
    }
}

@MainActor
private final class FakeLock: DeviceLocking {
    var current: (lock: DeviceModeLock, support: DeviceModeLockSupport) = (.none, .manual)
    var accepts = false
    private(set) var requests = 0
    private(set) var ends = 0
    var state: (lock: DeviceModeLock, support: DeviceModeLockSupport) { current }
    func request() async -> Bool {
        requests += 1
        if accepts { current = (.asam, .auto) }
        return accepts
    }
    var endGate = false
    private var endWaiting: [CheckedContinuation<Void, Never>] = []
    func openEnd() { endGate = false; endWaiting.forEach { $0.resume() }; endWaiting = [] }
    func end() async {
        ends += 1
        if endGate { await withCheckedContinuation { endWaiting.append($0) } }
        current = (.none, .manual)
    }
}

@MainActor
private final class Log {
    var applied: [DeviceModeProfile] = []
    var teardowns: [DeviceModeTeardownStep] = []
    var wipes: [DeviceModeWipeStep] = []
    var returns = 0
    var unloads = 0
    /// Runs inside every wipe step, to look at what else has happened by then.
    var duringWipe: () -> Void = {}
    var order: [String] = []
    var effects: DeviceModeEffects {
        DeviceModeEffects(apply: { self.applied.append($0) }, teardown: { self.teardowns.append($0) },
                          wipe: { self.duringWipe(); self.order.append("wipe"); self.wipes.append($0) },
                          returnToScan: { self.order.append("return"); self.returns += 1 },
                          unloadPage: { self.order.append("unload"); self.unloads += 1 })
    }
}

private let locked = LockedIdentity(deviceId: "dev-1", orgId: "org-1", type: "kiosk", configEpoch: 3)

@MainActor
final class DeviceModeProfileTests: XCTestCase {
    func testTheProfileTable() {
        for type in [DeviceType.scanner, .operator] {
            let p = DeviceModeProfile.profile(for: type)
            XCTAssertEqual(p.lock, .leave)
            XCTAssertEqual(p.bars, .shown)
            XCTAssertEqual(p.secondaries, .preset)
            XCTAssertEqual(p.navigation, .app)
            XCTAssertEqual(p.ops, .any)
        }
        XCTAssertEqual(DeviceModeProfile.profile(for: .scanner).awake, .armed)
        XCTAssertEqual(DeviceModeProfile.profile(for: .operator).awake, .foreground)
        for type in [DeviceType.customer, .monitor, .kiosk] {
            let p = DeviceModeProfile.profile(for: type)
            XCTAssertEqual(p.lock, .enter)
            XCTAssertEqual(p.awake, .always)
            XCTAssertEqual(p.bars, .hidden)
            XCTAssertEqual(p.secondaries, .off)
            XCTAssertEqual(p.navigation, .scanOnly)
            XCTAssertEqual(p.ops, .list(DeviceModeProfile.lockedAllowedOps))
        }
        XCTAssertEqual(DeviceModeProfile.unmanaged, DeviceModeProfile.profile(for: .scanner))
    }

    /// Every op and intent the wire contracts name, plus ones they do not. A locked profile allows exactly the list.
    func testUnmanagedAndStaffTypesRefuseBrightness() {
        XCTAssertFalse(DeviceModeProfile.unmanaged.allows(op: "brightness", body: [:]))
        for type in [DeviceType.scanner, .operator] {
            XCTAssertFalse(DeviceModeProfile.profile(for: type).allows(op: "brightness", body: [:]), "\(type)")
        }
    }

    /// B0 only declares the op: advertising `brightness` while `restoreBrightness` is a no-op would leave a page-set level behind.
    func testNoBrightnessFeatureWhileRestoreBrightnessIsANoOp() throws {
        let dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("PassBookScanner")
        var advertises = false
        var restoreIsNoOp = false
        for file in try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
        where file.pathExtension == "swift" && file.lastPathComponent != "DeviceModeProfile.swift" {
            let source = try String(contentsOf: file, encoding: .utf8)
            if source.contains("features") && source.contains("\"brightness\"") { advertises = true }
            if source.contains("case .restoreBrightness: break") { restoreIsNoOp = true }
        }
        XCTAssertFalse(advertises && restoreIsNoOp, "brightness is advertised but restoreBrightness is a no-op")
    }

    func testEveryContractOpInEveryProfile() {
        let ops = ["hello", "start", "stop", "nfcRead", "scanAck", "result", "revise", "dropped", "tagRead", "tagCancel",
                   "tagSession", "tagSessionHold", "apdu", "tagSessionEnd", "haptic", "customerBranding", "customerStatus", "signIn",
                   "openSettings", "openWindow", "download", "print", "crashReportsAck", "deviceMode", "readerDiscover",
                   "readerPair", "readerForget", "readerMode", "readerArm", "readerCardDone", "readerApdu", "tagCommand",
                   "tagWrite", "assignDisplays", "displayPost", "lockTask", "brightness", "unknownOp"]
        let allowed = Set(ContractOps.locked.map { $0.split(separator: ":").first.map(String.init) ?? $0 })
        XCTAssertTrue(Set(ContractOps.declared).isSubset(of: Set(ops)), "a contract op the table does not exercise")
        for type in DeviceType.allCases {
            let profile = DeviceModeProfile.profile(for: type)
            for op in ops {
                let expected = profile.locks ? allowed.contains(op) : op != "brightness"
                let body: [String: Any] = op == "readerArm" ? ["intent": "read"] : [:]
                XCTAssertEqual(profile.allows(op: op, body: body), expected, "\(type) \(op)")
            }
        }
    }

    func testEveryScanOpThePagePassesUnderKioskAndScanSettleDoesNot() {
        let kiosk = DeviceModeProfile.profile(for: .kiosk)
        for op in ["start", "stop", "scanAck", "result", "revise", "dropped", "nfcRead", "tagRead", "tagCancel"] {
            XCTAssertTrue(kiosk.allows(op: op, body: [:]), op)
        }
        XCTAssertFalse(kiosk.allows(op: "scanSettle", body: [:]))
        XCTAssertEqual(DeviceModeProfile.lockedAllowedOps, Set(ContractOps.locked))
        XCTAssertEqual(DeviceModeTeardownStep.allCases.map { "\($0)" }, ContractOps.teardown)
    }

    func testIntentsOnALockedProfile() {
        let p = DeviceModeProfile.profile(for: .kiosk)
        XCTAssertTrue(p.allows(op: "readerArm", body: ["intent": "read"]))
        XCTAssertFalse(p.allows(op: "readerArm", body: ["intent": "write"]))
        XCTAssertFalse(p.allows(op: "readerArm", body: ["intent": "program"]))
        XCTAssertFalse(p.allows(op: "readerArm", body: [:]))
        XCTAssertTrue(p.allows(op: "tagSession", body: [:]))
        XCTAssertTrue(p.allows(op: "tagSession", body: ["intent": "read"]))
        XCTAssertFalse(p.allows(op: "tagSession", body: ["intent": "write"]))
        XCTAssertFalse(p.allows(op: "tagSession", body: ["intent": 1]))
        XCTAssertFalse(p.allows(op: "start", body: ["intent": ["x"]]))
    }
}

@MainActor
final class DeviceModeRouterTests: XCTestCase {
    private func make(_ profile: DeviceModeProfile) -> (BridgeRouter, RecordingEmitter, RecordingHandler) {
        let emitter = RecordingEmitter()
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        let handler = RecordingHandler(ops: ["print", "download", "signIn", "openWindow", "start"])
        router.register(handler)
        router.profile = { profile }
        return (router, emitter, handler)
    }

    func testARefusedOpAnswersNotPermittedAndNeverReachesAHandler() {
        let (router, emitter, handler) = make(.profile(for: .kiosk))
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": []])
        for op in ["print", "download", "signIn", "openWindow", "neverHeardOf"] {
            router.dispatch(["version": 2, "op": op, "id": "r-\(op)"])
        }
        XCTAssertTrue(handler.handled.isEmpty)
        let refusals = emitter.events.filter { $0["event"] as? String == "shellResult" }
        XCTAssertEqual(refusals.count, 5)
        for refusal in refusals {
            XCTAssertEqual(refusal["ok"] as? Bool, false)
            XCTAssertEqual(refusal["code"] as? String, "NOT_PERMITTED")
        }
        XCTAssertEqual(refusals.compactMap { $0["id"] as? String }, ["r-print", "r-download", "r-signIn", "r-openWindow", "r-neverHeardOf"])
    }

    func testARefusedOpWithoutAValidIdIsDroppedQuietly() {
        let (router, emitter, handler) = make(.profile(for: .kiosk))
        router.dispatch(["version": 2, "op": "print"])
        router.dispatch(["version": 2, "op": "print", "id": ""])
        router.dispatch(["version": 2, "op": "print", "id": 7])
        router.dispatch(["version": 2, "op": "print", "id": String(repeating: "x", count: 101)])
        XCTAssertTrue(handler.handled.isEmpty)
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testAnAllowedOpStillGoesThrough() {
        let (router, _, handler) = make(.profile(for: .kiosk))
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": []])
        router.dispatch(["version": 2, "op": "start"])
        XCTAssertEqual(handler.handled.map(\.op), ["start"])
    }

    func testAnUnlockedProfileRefusesNothing() {
        let (router, emitter, handler) = make(.unmanaged)
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": []])
        router.dispatch(["version": 2, "op": "print", "id": "p"])
        XCTAssertEqual(handler.handled.map(\.op), ["print"])
        XCTAssertFalse(emitter.events.contains { $0["code"] as? String == "NOT_PERMITTED" })
    }

    func testNegotiationNeverRelaxesTheProfile() {
        let (router, emitter, handler) = make(.profile(for: .kiosk))
        // A hello that claims every feature.
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": ["deviceMode", "lockTask", "download", "print", "shell"]])
        router.dispatch(["version": 2, "op": "download", "id": "d"])
        XCTAssertTrue(handler.handled.isEmpty)
        XCTAssertEqual(emitter.events.last?["code"] as? String, "NOT_PERMITTED")
    }
}

final class ScanOnlyNavigationTests: XCTestCase {
    private func info(_ url: String?, tap: Bool = false, main: Bool = true, newWindow: Bool = false, download: Bool = false) -> NavigationInfo {
        NavigationInfo(url: url.flatMap(URL.init(string:)), isLinkTap: tap, isMainFrameTarget: main && !newWindow,
                       isTargetNil: newWindow, sourceIsMainFrame: true, shouldDownload: download)
    }
    private func plan(_ info: NavigationInfo) -> NavigationPolicy.Plan { ScanOnlyNavigation.plan(info, debugOrigin: nil) }

    func testTheMainFrameStaysOnScan() {
        XCTAssertEqual(plan(info("https://passbook.mobile/scan")), .allow)
        XCTAssertEqual(plan(info("https://passbook.mobile/scan/pair?code=1")), .allow)
        for url in ["https://passbook.mobile/admin", "https://passbook.mobile/", "https://passbook.mobile/scanner",
                    "https://passbook.mobile/login", "https://evil.example/scan", "http://passbook.mobile/scan",
                    "https://user@passbook.mobile/scan", "about:blank", "mailto:a@b.c", "tel:1", "https://example.com"] {
            XCTAssertEqual(plan(info(url, tap: true)), .cancel, url)
        }
        XCTAssertEqual(plan(info(nil)), .cancel)
    }

    func testNothingOpensExternallyOrInAWindow() {
        for url in ["https://example.com", "mailto:a@b.c", "https://passbook.mobile/scan", "https://passbook.mobile/admin"] {
            XCTAssertEqual(plan(info(url, tap: true, newWindow: true)), .cancel, url)
            if !url.contains("passbook.mobile") { XCTAssertEqual(plan(info(url, tap: true, main: false)), .cancel, url) }
        }
    }

    func testTheIssuerAndTheSignInInterceptAreCancelled() {
        let logout = "https://id.plrs.im/application/o/passbook/end-session/?post_logout_redirect_uri=https%3A%2F%2Fpassbook.mobile%2Flogin"
        for main in [true, false] {
            XCTAssertEqual(plan(info(logout, tap: true, main: main)), .cancel)
            XCTAssertEqual(plan(info("https://id.plrs.im/x", main: main)), .cancel)
        }
        XCTAssertEqual(plan(info(logout, newWindow: true)), .cancel)
    }

    func testDownloadsAreCancelled() {
        XCTAssertEqual(plan(info("https://passbook.mobile/scan", download: true)), .cancel)
        XCTAssertFalse(ScanOnlyNavigation.allowsResponse(canShowMIMEType: false, contentDisposition: nil))
        XCTAssertFalse(ScanOnlyNavigation.allowsResponse(canShowMIMEType: true, contentDisposition: "attachment; filename=a.pdf"))
        XCTAssertFalse(ScanOnlyNavigation.allowsResponse(canShowMIMEType: true, contentDisposition: " Attachment"))
        XCTAssertTrue(ScanOnlyNavigation.allowsResponse(canShowMIMEType: true, contentDisposition: "inline"))
        XCTAssertTrue(ScanOnlyNavigation.allowsResponse(canShowMIMEType: true, contentDisposition: nil))
    }

    func testTheLockScriptBlocksShowPickerCalloutAndSelection() {
        let script = ScanOnlyNavigation.lockScript
        for needle in ["HTMLInputElement.prototype.showPicker", "-webkit-touch-callout:none", "-webkit-user-select:none"] {
            XCTAssertTrue(script.contains(needle), needle)
        }
    }

    @MainActor
    func testLinkPreviewAndTextMenusAreOffOnlyWhileLocked() {
        let web = WKWebView(frame: .zero)
        ScanOnlyNavigation.configure(webView: web, locked: true)
        XCTAssertFalse(web.allowsLinkPreview)
        XCTAssertFalse(web.configuration.preferences.isTextInteractionEnabled)
        ScanOnlyNavigation.configure(webView: web, locked: false)
        XCTAssertTrue(web.allowsLinkPreview)
        XCTAssertTrue(web.configuration.preferences.isTextInteractionEnabled)
    }

    func testARefusedLoadWithNoScannerPageOffersReload() {
        let scan = URL(string: "https://passbook.mobile/scan")
        XCTAssertTrue(ScanOnlyNavigation.showsErrorAfterCancel(currentURL: nil, hasCover: false))
        XCTAssertTrue(ScanOnlyNavigation.showsErrorAfterCancel(currentURL: URL(string: "about:blank"), hasCover: false))
        XCTAssertTrue(ScanOnlyNavigation.showsErrorAfterCancel(currentURL: scan, hasCover: true))
        XCTAssertFalse(ScanOnlyNavigation.showsErrorAfterCancel(currentURL: scan, hasCover: false))
    }

    func testAFrameOriginThatIsNotABridgeOriginIsRefused() {
        let page = URL(string: "https://passbook.mobile/scan")
        XCTAssertTrue(NavigationPolicy.acceptsBridgeMessage(name: "passbookNative", isMainFrame: true, pageURL: page,
                                                            frameOrigin: URL(string: "https://passbook.mobile"), debugOrigin: nil))
        XCTAssertFalse(NavigationPolicy.acceptsBridgeMessage(name: "passbookNative", isMainFrame: true, pageURL: page,
                                                             frameOrigin: URL(string: "https://evil.example"), debugOrigin: nil))
        XCTAssertFalse(NavigationPolicy.acceptsBridgeMessage(name: "passbookNative", isMainFrame: true, pageURL: page,
                                                             frameOrigin: URL(string: "http://passbook.mobile"), debugOrigin: nil))
    }

    func testTheLockScriptBlocksFileChooserPrintAndShare() {
        let script = ScanOnlyNavigation.lockScript
        for needle in ["type=file", "'file'", "window, 'print'", "'share'", "'canShare'"] {
            XCTAssertTrue(script.replacingOccurrences(of: "\"", with: "'").contains(needle.replacingOccurrences(of: "type=file", with: "'file'")), needle)
        }
    }
}

@MainActor
final class DeviceModeControllerTests: XCTestCase {
    private func make(identity: LockedIdentity? = locked, read: ModeRead = .failed(.readFailed), accepts: Bool = true)
        -> (DeviceModeHandler, FakeStore, FakeReader, FakeLock, Log, RecordingEmitter) {
        let store = FakeStore(identity), reader = FakeReader(read), lock = FakeLock(), log = Log(), emitter = RecordingEmitter()
        lock.accepts = accepts
        let handler = DeviceModeHandler(store: store, reader: reader, lock: lock, effects: log.effects, emitter: emitter)
        return (handler, store, reader, lock, log, emitter)
    }

    private func type(_ type: DeviceType, device: String = "dev-1", org: String = "org-1", epoch: Int = 4, suspended: Bool = false,
                      replaces: String? = nil) -> ModeRead {
        .type(deviceId: device, orgId: org, type: type, configEpoch: epoch, suspended: suspended, replaces: replaces)
    }

    func testThePageResetOfAnExchangeLoadLeavesItsBindingCookieAlone() async {
        let (handler, _, _, _, log, _) = make()
        let auth = FakeAuthSession(), web = FakeWebPort()
        let secrets = SignInSecrets.generate { Data(repeating: 7, count: $0) }
        let signIn = SignInHandler(auth: auth, port: web, makeSecrets: { secrets })
        signIn.attach(BridgeContext(emitter: RecordingEmitter()))
        handler.effects.teardown = { step in
            log.teardowns.append(step)
            signIn.applyTeardown(step)
        }
        auth.immediate = .callback(URL(string: "https://passbook.mobile/auth/native/return?code=\(String(repeating: "C", count: 43))&state=\(secrets.state)")!)
        signIn.handle(BridgeMessage(op: "signIn", version: 2, body: ["version": 2, "op": "signIn", "id": "s1", "next": "/scan"],
                                    ready: true, wireVersion: 2, inForeground: true), reply: RecordingEmitter())
        await signIn.running?.value
        XCTAssertEqual(web.loads.count, 1)
        // The exchange navigation starts; the router calls the handlers in registration order, sign-in first.
        signIn.pageStarted()
        handler.pageStarted()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertTrue(log.teardowns.contains(.dismissAuthSheet))
        XCTAssertEqual(web.clears, 0)
        signIn.pageLoaded()
        for _ in 0..<500 where web.clears == 0 { await Task.yield() }
        XCTAssertEqual(web.clears, 1)
    }

    func testAReplacementReadRebindsTheLockWithoutAWipe() async {
        let (handler, store, _, lock, log, _) = make(read: type(.kiosk, device: "dev-2", epoch: 9, replaces: "dev-1"))
        await handler.controller.refresh(id: "r")
        XCTAssertEqual(store.identity, LockedIdentity(deviceId: "dev-2", orgId: "org-1", type: "kiosk", configEpoch: 9))
        XCTAssertEqual(log.wipes.count, 0)
        XCTAssertEqual(log.unloads, 0)
        XCTAssertEqual(lock.ends, 0)
        XCTAssertTrue(handler.profile.locks)
        XCTAssertEqual(handler.controller.lastEvent?.ok, true)
    }

    func testAReplacementReadThatDoesNotQualifyKeepsTheForeignWipe() async {
        let reads: [ModeRead] = [
            type(.kiosk, device: "dev-2", org: "org-2", replaces: "dev-1"),
            type(.kiosk, device: "dev-2", replaces: "dev-9"),
            type(.kiosk, device: "dev-2"),
        ]
        for read in reads {
            let (handler, store, _, lock, log, _) = make(read: read)
            await handler.controller.refresh(id: "x")
            XCTAssertEqual(store.identity?.deviceId, "dev-1", "\(read)")
            XCTAssertEqual(log.wipes.count, DeviceModeWipeStep.allCases.count, "\(read)")
            XCTAssertEqual(lock.ends, 0)
        }
    }

    func testReplacementIntoAReleasingTypeReleasesWithoutAWipe() async {
        for t in [DeviceType.scanner, .operator] {
            let (handler, store, _, lock, log, _) = make(read: type(t, device: "dev-2", replaces: "dev-1"))
            await handler.controller.refresh(id: "r")
            XCTAssertNil(store.identity, "\(t)")
            XCTAssertEqual(log.wipes.count, 0, "\(t)")
            XCTAssertEqual(lock.ends, 1, "\(t)")
            XCTAssertFalse(handler.profile.locks)
        }
    }

    func testReplacesEqualToDeviceIdNeverRebinds() async {
        XCTAssertNil(DeviceModeRules.rebound(locked: locked, read: type(.kiosk, device: "dev-1", replaces: "dev-1")))
        let (handler, store, _, _, log, _) = make(read: type(.kiosk, device: "dev-2", replaces: "dev-2"))
        await handler.controller.refresh(id: "s")
        XCTAssertEqual(store.identity?.deviceId, "dev-1")
        XCTAssertEqual(log.wipes.count, DeviceModeWipeStep.allCases.count)
    }

    func testAnUnauthorizedReadCarryingReplacesDoesNotRebind() async {
        let (handler, store, _, _, log, _) = make(read: .unauthorized(reason: .removed, deviceId: "dev-2", orgId: "org-1"))
        await handler.controller.refresh(id: "u")
        XCTAssertEqual(store.identity?.deviceId, "dev-1")
        XCTAssertEqual(log.wipes.count, DeviceModeWipeStep.allCases.count)
    }

    func testAnUnauthorizedReadNeverRebinds() {
        let read = ModeRead.unauthorized(reason: .removed, deviceId: "dev-2", orgId: "org-1")
        XCTAssertNil(DeviceModeRules.rebound(locked: locked, read: read))
    }

    func testReplacesIsIgnoredWithNoLockedIdentity() async {
        let (handler, store, _, _, log, _) = make(identity: nil, read: type(.scanner, device: "dev-2", replaces: "dev-1"))
        await handler.controller.refresh(id: "n")
        XCTAssertNil(store.identity)
        XCTAssertEqual(log.wipes.count, 0)
        XCTAssertNil(DeviceModeRules.rebound(locked: nil, read: type(.kiosk, device: "dev-2", replaces: "dev-1")))
    }

    func testTheRepeatReadAfterARebindMatchesNormally() async {
        let (handler, store, _, _, log, _) = make(read: type(.kiosk, device: "dev-2", epoch: 9, replaces: "dev-1"))
        await handler.controller.refresh(id: "a")
        await handler.controller.refresh(id: "b")
        XCTAssertEqual(store.identity?.deviceId, "dev-2")
        XCTAssertEqual(log.wipes.count, 0)
        XCTAssertNil(DeviceModeRules.rebound(locked: store.identity, read: type(.kiosk, device: "dev-2", replaces: "dev-1")))
    }

    func testARebindSurvivesARelaunch() async {
        let suite = "mobile.passbook.tests.rebind"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = DeviceModeStore(defaults: defaults)
        store.identity = locked
        let lock = FakeLock(), log = Log()
        let handler = DeviceModeHandler(store: store, reader: FakeReader(type(.kiosk, device: "dev-2", epoch: 9, replaces: "dev-1")),
                                        lock: lock, effects: log.effects, emitter: RecordingEmitter())
        await handler.controller.refresh(id: "p")
        XCTAssertEqual(DeviceModeStore(defaults: defaults).identity,
                       LockedIdentity(deviceId: "dev-2", orgId: "org-1", type: "kiosk", configEpoch: 9))
    }

    func testThePersistedProfileIsAppliedBeforeAnyReadOrLoad() {
        let (handler, _, reader, lock, log, emitter) = make()
        XCTAssertEqual(handler.profile, .profile(for: .kiosk))
        handler.controller.applyPersisted()
        XCTAssertEqual(log.applied, [.profile(for: .kiosk)])
        XCTAssertEqual(reader.reads, 0)
        XCTAssertEqual(lock.requests, 0)
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testNothingPersistedStartsUnmanaged() {
        let (handler, _, _, _, log, _) = make(identity: nil)
        handler.controller.applyPersisted()
        XCTAssertEqual(log.applied, [.unmanaged])
    }

    func testAnIdentityThisBuildCannotNameStillLocks() {
        let (handler, _, _, _, _, _) = make(identity: LockedIdentity(deviceId: "d", orgId: "o", type: "hologram", configEpoch: 1))
        XCTAssertTrue(handler.profile.locks)
    }

    func testAKioskReadPersistsTheIdentityAndEntersTheLock() async {
        let (handler, store, _, lock, log, emitter) = make(identity: nil, read: .type(deviceId: "d", orgId: "o", type: .kiosk, configEpoch: 2, suspended: false))
        await handler.controller.start()
        XCTAssertEqual(store.identity, LockedIdentity(deviceId: "d", orgId: "o", type: "kiosk", configEpoch: 2))
        XCTAssertEqual(lock.requests, 1)
        XCTAssertEqual(log.applied.last, .profile(for: .kiosk))
        XCTAssertEqual(emitter.events.last?["event"] as? String, "deviceMode")
        XCTAssertEqual(emitter.events.last?["lock"] as? String, "asam")
        XCTAssertEqual(emitter.events.last?["lockSupport"] as? String, "auto")
    }

    func testWithoutAutonomousModeTheLockIsReportedAsItIs() async {
        let (handler, _, _, _, _, emitter) = make(identity: nil, read: type(.kiosk), accepts: false)
        await handler.controller.start()
        XCTAssertEqual(emitter.events.last?["lock"] as? String, "none")
        XCTAssertEqual(emitter.events.last?["lockSupport"] as? String, "manual")
    }

    // MARK: release

    private func releases(_ read: ModeRead, identity: LockedIdentity? = locked) async -> (released: Bool, wipes: Int, store: FakeStore, handler: DeviceModeHandler) {
        let (handler, store, _, _, log, _) = make(identity: identity, read: read)
        handler.controller.applyPersisted()
        await handler.controller.refresh(id: "x")
        return (store.identity == nil && identity != nil, log.wipes.count, store, handler)
    }

    func testAnUnpairedReadForTheLockedDeviceReleasesAndWipes() async {
        let r = await releases(.unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-1"))
        XCTAssertTrue(r.released)
        XCTAssertEqual(r.wipes, DeviceModeWipeStep.allCases.count)
        XCTAssertEqual(r.handler.profile, .unmanaged)
    }

    func testEveryOtherReadKeepsTheLockAndWipesNothing() async {
        let reads: [(String, ModeRead)] = [
            ("removed", .unauthorized(reason: .removed, deviceId: "dev-1", orgId: "org-1")),
            ("401 without a reason", .failed(.readFailed)),
            ("network error", .failed(.readFailed)),
            ("unknown type", .failed(.unknownType)),
            ("lapsed plan", type(.kiosk, suspended: true)),
        ]
        for (name, read) in reads {
            let r = await releases(read)
            XCTAssertFalse(r.released, name)
            XCTAssertEqual(r.wipes, 0, name)
            XCTAssertEqual(r.store.identity?.deviceId, "dev-1", name)
            XCTAssertTrue(r.handler.profile.locks, name)
        }
    }

    // MARK: review fixes

    func testAnUnmanagedLaunchWithOurSessionStillOnEndsIt() async {
        let (handler, _, _, lock, _, _) = make(identity: nil)
        lock.current = (.asam, .auto)
        await handler.controller.start()
        XCTAssertEqual(lock.ends, 1)
        XCTAssertEqual(lock.state.lock, .none)
    }

    func testALockedReadDuringTheStaleEndStillLeavesTheDeviceLocked() async {
        let (handler, _, _, lock, _, _) = make(identity: nil, read: .type(deviceId: "dev-1", orgId: "org-1", type: .kiosk,
                                                                              configEpoch: 1, suspended: false))
        lock.current = (.asam, .auto)
        lock.endGate = true
        let start = Task { @MainActor in await handler.controller.start() }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(lock.ends, 1)
        let read = Task { @MainActor in await handler.controller.refresh() }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(lock.requests, 0)  // the lock decision waits for the end
        lock.openEnd()
        await start.value
        await read.value
        XCTAssertEqual(lock.state.lock, .asam)
        XCTAssertGreaterThanOrEqual(lock.requests, 1)
    }

    /// M1: an op that lands while the lock is still ending must not outlive the release.
    func testABrightnessOpDuringTheEndOfTheLockIsRestoredWhenTheUnmanagedProfileApplies() async {
        let (handler, _, _, lock, log, emitter) = make(read: .unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-1"))
        let screen = FakeScreen(0.6)
        let allowed: () -> Bool = { handler.profile.allows(op: "brightness", body: [:]) }
        let controller = BrightnessController(screen: { screen }, store: FakeBrightnessStore(), ticker: FakeTicker(),
                                              delayer: FakeDelayer(), now: { 1 }, reduceMotion: { false }, allowed: allowed)
        let page = BrightnessHandler(controller: controller, allowed: allowed)
        var effects = log.effects
        effects.apply = { page.profileApplied($0) }
        effects.teardown = { if $0 == .restoreBrightness { page.restore() } }
        handler.effects = effects
        lock.current = (.asam, .auto)
        lock.endGate = true
        let release = Task { @MainActor in await handler.controller.refresh() }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(lock.ends, 1)
        XCTAssertTrue(allowed())  // the profile is still the locked one while the end runs
        page.handle(BridgeMessage(op: "brightness", version: 2, body: ["id": "m1", "level": 1.0], ready: true, wireVersion: 2,
                                  inForeground: true), reply: emitter)
        XCTAssertEqual(screen.level, 1)
        lock.openEnd()
        await release.value
        XCTAssertEqual(screen.level, 0.6)
        XCTAssertFalse(allowed())
    }

    func testALockedLaunchAndStaffGuidedAccessAreNotEnded() async {
        let (handler, _, _, lock, _, _) = make()
        lock.current = (.asam, .auto)
        await handler.controller.start()
        XCTAssertEqual(lock.ends, 0)
        let (other, _, _, guided, _, _) = make(identity: nil)
        guided.current = (.guided, .manual)
        await other.controller.start()
        XCTAssertEqual(guided.ends, 0)
    }

    func testReleaseOrderBlanksThenWipesThenForgetsThenEndsTheLock() async {
        let (handler, store, _, lock, log, _) = make(read: .unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-1"))
        var seen: [(identity: Bool, ends: Int)] = []
        log.duringWipe = { seen.append((store.identity != nil, lock.ends)) }
        await handler.controller.refresh(id: "x")
        XCTAssertEqual(seen.count, DeviceModeWipeStep.allCases.count)
        XCTAssertTrue(seen.allSatisfy { $0.identity && $0.ends == 0 }, "the identity and the lock outlive the wipe")
        XCTAssertEqual(log.order.first, "unload")
        XCTAssertEqual(log.order.last, "return")
        XCTAssertNil(store.identity)
        XCTAssertEqual(lock.ends, 1)
    }

    func testALostCredentialWipesKeepsTheLockAndWipesOnce() async {
        let (handler, store, reader, lock, log, _) = make(read: .failed(.noCredential))
        await handler.controller.refresh(id: "a")
        XCTAssertEqual(log.wipes.count, DeviceModeWipeStep.allCases.count)
        XCTAssertEqual(log.unloads, 1)
        XCTAssertEqual(log.returns, 1)
        XCTAssertNotNil(store.identity)
        XCTAssertEqual(lock.ends, 0)
        XCTAssertTrue(handler.profile.locks)
        await handler.controller.refresh(id: "b")  // the reload reads again: no second wipe
        XCTAssertEqual(log.unloads, 1)
        XCTAssertEqual(reader.reads, 2)
        reader.next = type(.kiosk)
        await handler.controller.refresh(id: "c")  // a good read re-arms it
        reader.next = .failed(.noCredential)
        await handler.controller.refresh(id: "d")
        XCTAssertEqual(log.unloads, 2)
    }

    func testAReadForAnotherDeviceOrOrgStopsThePageButKeepsTheLock() async {
        let reads: [ModeRead] = [
            .unauthorized(reason: .unpaired, deviceId: "dev-2", orgId: "org-1"),
            .unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-2"),
            type(.kiosk, device: "dev-2"), type(.kiosk, org: "org-2"), type(.scanner, device: "dev-2"),
        ]
        for read in reads {
            let (handler, store, _, lock, log, _) = make(read: read)
            await handler.controller.refresh(id: "x")
            XCTAssertEqual(log.wipes.count, DeviceModeWipeStep.allCases.count, "\(read)")
            XCTAssertEqual(log.unloads, 1)
            XCTAssertEqual(store.identity?.deviceId, "dev-1")
            XCTAssertEqual(lock.ends, 0)
            XCTAssertTrue(handler.profile.locks)
        }
    }

    func testTenHintsInAFlightCostTwoReadsAndAnEventEach() async {
        let (handler, _, reader, _, _, emitter) = make(read: type(.kiosk))
        reader.gate = true
        let first = Task { await handler.controller.refresh(id: "h0") }
        for _ in 0..<50 where reader.reads == 0 { await Task.yield() }
        let rest = (1..<10).map { n in Task { await handler.controller.refresh(id: "h\(n)") } }
        for _ in 0..<20 { await Task.yield() }
        reader.open()
        await first.value
        for task in rest { await task.value }
        XCTAssertEqual(reader.reads, 2)
        let ids = Set(emitter.events.compactMap { $0["id"] as? String })
        XCTAssertEqual(ids, Set((0..<10).map { "h\($0)" }))
    }

    func testAsamAlreadyOnForGuidedAccessIsStillRequested() async {
        let (handler, _, _, lock, _, _) = make(identity: nil, read: type(.kiosk))
        lock.current = (.guided, .manual)
        lock.accepts = true
        await handler.controller.refresh(id: "x")
        XCTAssertEqual(lock.requests, 1)
        XCTAssertEqual(lock.current.lock, .asam)
    }

    func testAMissingIdentityNeverReleasesAnything() async {
        let r = await releases(.unauthorized(reason: .unpaired, deviceId: "dev-1", orgId: "org-1"), identity: nil)
        XCTAssertEqual(r.wipes, 0)
    }

    func testAnInPlaceSwitchToScannerReleasesTheLockWithoutAWipe() async {
        let (handler, store, _, lock, log, _) = make(read: type(.scanner))
        await handler.controller.refresh()
        XCTAssertNil(store.identity)
        XCTAssertEqual(lock.ends, 1)
        XCTAssertTrue(log.wipes.isEmpty)
        XCTAssertEqual(handler.profile, .profile(for: .scanner))
    }

    func testAPageMessageNeverReleasesTheLock() async {
        let (handler, store, reader, _, log, _) = make(read: .failed(.readFailed))
        let ours = BridgeMessage(op: "deviceMode", version: 2, body: ["type": "scanner", "lock": "none", "release": true, "id": "h"],
                                 ready: true, wireVersion: 2, inForeground: true)
        handler.handle(ours, reply: RecordingEmitter())
        XCTAssertEqual(reader.reads, 0)  // extra keys: no read, nothing changes
        XCTAssertNotNil(store.identity)
        XCTAssertTrue(log.wipes.isEmpty)
        XCTAssertTrue(handler.profile.locks)
    }

    func testTheHintAsksForAReadAndNothingElse() async {
        let (handler, _, reader, _, _, emitter) = make(read: type(.kiosk))
        handler.handle(BridgeMessage(op: "deviceMode", version: 2, body: ["version": 2, "op": "deviceMode", "id": "h1"],
                                     ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        for _ in 0..<50 where reader.reads == 0 { await Task.yield() }
        XCTAssertEqual(reader.reads, 1)
        for _ in 0..<50 where emitter.events.isEmpty { await Task.yield() }
        XCTAssertEqual(emitter.events.first?["id"] as? String, "h1")
        for body in [["id": ""], ["id": 4], [:], ["id": String(repeating: "a", count: 101)]] as [[String: Any]] {
            handler.handle(BridgeMessage(op: "deviceMode", version: 2, body: body, ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        }
        await Task.yield()
        XCTAssertEqual(reader.reads, 1)
    }

    // MARK: wipe and teardown

    func testTeardownNeverWipesAndRunsEveryStep() {
        let (handler, _, _, _, log, _) = make()
        handler.pageStarted()
        XCTAssertEqual(log.teardowns, DeviceModeTeardownStep.allCases)
        XCTAssertTrue(log.wipes.isEmpty)
        XCTAssertEqual(log.applied.last, .profile(for: .kiosk))
        XCTAssertEqual(log.returns, 0)
    }

    func testAReloadAndARefreshNeverWipe() async {
        let (handler, _, _, _, log, _) = make(read: type(.kiosk))
        handler.pageStarted()
        await handler.controller.refresh()
        await handler.controller.refresh()
        XCTAssertTrue(log.wipes.isEmpty)
    }

    func testTheWipeRunsEveryStepAndReloadsNothing() async {
        let (handler, _, _, _, log, _) = make()
        await handler.wipe()
        XCTAssertEqual(log.wipes, DeviceModeWipeStep.allCases)
        XCTAssertEqual(log.returns, 0)
        XCTAssertEqual(DeviceModeWipeStep.allCases, [.cookie, .websiteData, .pushToken, .offlineQueue, .cachedRosters])
    }

    func testTheLockIsRequestedAgainWhenTheOSDropsIt() async {
        let (handler, _, _, lock, _, emitter) = make()
        await handler.controller.lockChanged()
        XCTAssertEqual(lock.requests, 1)
        XCTAssertEqual(emitter.events.last?["event"] as? String, "lockChanged")
    }

    func testPowerIsThrottledToOnceAMinute() {
        var throttle = PowerThrottle()
        let t = Date(timeIntervalSince1970: 1000)
        XCTAssertTrue(throttle.allow(at: t))
        XCTAssertFalse(throttle.allow(at: t.addingTimeInterval(59)))
        XCTAssertTrue(throttle.allow(at: t.addingTimeInterval(60)))
        XCTAssertFalse(throttle.allow(at: t.addingTimeInterval(61)))
    }

    func testThermalStatesMapOntoThePagesThree() {
        XCTAssertEqual(thermalStateName(.nominal), "nominal")
        XCTAssertEqual(thermalStateName(.fair), "nominal")
        XCTAssertEqual(thermalStateName(.serious), "slow")
        XCTAssertEqual(thermalStateName(.critical), "off")
    }

    func testPowerWithoutABatteryLevelStillCarriesTheHeat() {
        let none = DeviceModeHandler.powerFields(level: -1, state: .unknown, thermal: .critical)
        XCTAssertEqual(none["event"] as? String, "power")
        XCTAssertEqual(none["thermalState"] as? String, "off")
        XCTAssertNil(none["pct"])
        XCTAssertNil(none["charging"])
        let some = DeviceModeHandler.powerFields(level: 0.5, state: .charging, thermal: .nominal)
        XCTAssertEqual(some["pct"] as? Int, 50)
        XCTAssertEqual(some["charging"] as? Bool, true)
    }

    func testEventsAreOnlyDeliveredToTheScanPageOfTheAppOrigin() {
        for name in ["deviceMode", "lockChanged", "power"] {
            XCTAssertTrue(NavigationPolicy.trustsPage(URL(string: "https://passbook.mobile/scan"), name: name, debugOrigin: nil), name)
            XCTAssertFalse(NavigationPolicy.trustsPage(URL(string: "https://passbook.mobile/admin"), name: name, debugOrigin: nil), name)
            XCTAssertFalse(NavigationPolicy.trustsPage(URL(string: "https://example.com/scan"), name: name, debugOrigin: nil), name)
        }
    }
}

final class ModeResponseParserTests: XCTestCase {
    private func parse(_ status: Int, _ json: String, type: String = "application/json", redirected: Bool = false) -> ModeRead {
        ModeResponseParser.parse(status: status, redirected: redirected, contentType: type, body: Data(json.utf8))
    }
    private let ok = #"{"deviceId":"d","orgId":"o","type":"kiosk","configEpoch":3,"suspended":false}"#

    func testTheExactShapeParses() {
        XCTAssertEqual(parse(200, ok), .type(deviceId: "d", orgId: "o", type: .kiosk, configEpoch: 3, suspended: false))
    }

    func testReplacesParsesWhenPresentAndIsStrictlyAnId() {
        let withReplaces = ok.replacingOccurrences(of: "}", with: #","replaces":"x"}"#)
        XCTAssertEqual(parse(200, withReplaces), .type(deviceId: "d", orgId: "o", type: .kiosk, configEpoch: 3, suspended: false, replaces: "x"))
        XCTAssertEqual(parse(200, ok.replacingOccurrences(of: "}", with: #","replaces":7}"#)), .failed(.readFailed))
        XCTAssertEqual(parse(200, ok.replacingOccurrences(of: "}", with: #","replaces":""}"#)), .failed(.readFailed))
    }

    func testReplacesNullFailsClosedAndNeverRebinds() {
        let read = parse(200, ok.replacingOccurrences(of: "}", with: #","replaces":null}"#))
        XCTAssertEqual(read, .failed(.readFailed))
        XCTAssertNil(DeviceModeRules.rebound(locked: LockedIdentity(deviceId: "d", orgId: "o", type: "kiosk", configEpoch: 1), read: read))
    }

    func testAnythingElseFailsClosed() {
        XCTAssertEqual(parse(200, ok, redirected: true), .failed(.readFailed))
        XCTAssertEqual(parse(200, ok, type: "text/html"), .failed(.readFailed))
        XCTAssertEqual(parse(200, ok.replacingOccurrences(of: "}", with: #","x":1}"#)), .failed(.readFailed))
        XCTAssertEqual(parse(200, ok.replacingOccurrences(of: "false", with: "0")), .failed(.readFailed))
        XCTAssertEqual(parse(200, ok.replacingOccurrences(of: "kiosk", with: "hologram")), .failed(.unknownType))
        XCTAssertEqual(parse(302, ok), .failed(.readFailed))
        XCTAssertEqual(parse(500, ok), .failed(.readFailed))
        XCTAssertEqual(parse(200, "nope"), .failed(.readFailed))
        let problem = #"{"type":"t","title":"T","detail":"d","status":401,"code":"SCANNER_REVOKED","reason":"unpaired","deviceId":"d"}"#
        XCTAssertEqual(parse(401, problem, type: "application/problem+json"), .unauthorized(reason: .unpaired, deviceId: "d", orgId: nil))
        XCTAssertEqual(parse(401, problem.replacingOccurrences(of: "unpaired", with: "nope"), type: "application/problem+json"), .failed(.readFailed))
        XCTAssertEqual(parse(401, problem.replacingOccurrences(of: #","reason":"unpaired""#, with: ""), type: "application/problem+json"), .failed(.readFailed))
        XCTAssertEqual(parse(401, problem, type: "application/json"), .failed(.readFailed))
    }
}

@MainActor
final class GuidedAccessLockTests: XCTestCase {
    private var suite: String!
    private var defaults: UserDefaults!
    override func setUp() {
        suite = "mobile.passbook.tests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }
    override func tearDown() { defaults.removePersistentDomain(forName: suite) }

    private final class OS: @unchecked Sendable {
        var on = false
        var accepts = true
        var requests: [Bool] = []
    }

    private func lock(_ os: OS) -> GuidedAccessLock {
        GuidedAccessLock(defaults: defaults, isOn: { os.on }, session: { enabled, done in
            os.requests.append(enabled)
            if os.accepts { os.on = enabled }
            done(os.accepts)
        })
    }

    func testARelaunchReportsAsamAndEndsIt() async {
        let os = OS()
        let first = lock(os)
        let accepted = await first.request()
        XCTAssertTrue(accepted)
        XCTAssertEqual(first.state.lock, .asam)
        let relaunched = lock(os)  // new process: nothing in memory
        XCTAssertEqual(relaunched.state.lock, .asam)
        XCTAssertEqual(relaunched.state.support, .auto)
        await relaunched.end()
        XCTAssertEqual(os.requests, [true, false])
        XCTAssertFalse(os.on)
        XCTAssertEqual(relaunched.state.lock, .none)
    }

    func testTheFlagClearsOnlyAfterTheOSAnswersTheEnd() async {
        let os = OS()
        let key = "mobile.passbook.deviceMode.asamEntered"
        var duringEnd: Bool?
        let l = GuidedAccessLock(defaults: defaults, isOn: { os.on }, session: { enabled, done in
            if !enabled { duringEnd = self.defaults.bool(forKey: key) }
            os.on = enabled
            done(true)
        })
        _ = await l.request()
        await l.end()
        XCTAssertEqual(duringEnd, true)
        XCTAssertFalse(defaults.bool(forKey: key))
    }

    func testARefusedEndKeepsTheFlagAndTheNextEndTriesAgain() async {
        let os = OS()
        let l = lock(os)
        _ = await l.request()
        os.accepts = false
        await l.end()
        XCTAssertTrue(defaults.bool(forKey: "mobile.passbook.deviceMode.asamEntered"))
        XCTAssertEqual(l.state.lock, .asam)
        os.accepts = true
        await l.end()
        XCTAssertEqual(os.requests, [true, false, false])
        XCTAssertFalse(os.on)
        XCTAssertFalse(defaults.bool(forKey: "mobile.passbook.deviceMode.asamEntered"))
    }

    func testGuidedAccessStaffStartedIsAskedForAsamButNeverEnded() async {
        let os = OS()
        os.on = true
        let l = lock(os)
        XCTAssertEqual(l.state.lock, .guided)
        await l.end()
        XCTAssertTrue(os.requests.isEmpty)
        let accepted = await l.request()
        XCTAssertTrue(accepted)
        XCTAssertEqual(os.requests, [true])
    }

    func testARefusedRequestIsNotAsam() async {
        let os = OS()
        os.accepts = false
        let l = lock(os)
        let accepted = await l.request()
        XCTAssertFalse(accepted)
        XCTAssertEqual(l.state.lock, .none)
    }

    func testTheFlagClearsWhenTheOSDropsTheSession() async {
        let os = OS()
        let l = lock(os)
        _ = await l.request()
        os.on = false
        l.statusChanged()
        XCTAssertEqual(l.state.lock, .none)
        os.on = true  // staff start Guided Access afterwards: not ours
        XCTAssertEqual(l.state.lock, .guided)
    }

    func testAStateReadWhileTheOSLagsKeepsTheFlagAndSettlesOnceItIsOn() async {
        let os = OS()
        let key = "mobile.passbook.deviceMode.asamEntered"
        let l = GuidedAccessLock(defaults: defaults, isOn: { os.on }, session: { _, done in done(true) })
        _ = await l.request()  // accepted, the OS still reports off
        XCTAssertEqual(l.state.lock, .none)
        l.statusChanged()
        XCTAssertEqual(l.state.lock, .none)
        XCTAssertTrue(defaults.bool(forKey: key))
        os.on = true
        l.statusChanged()
        XCTAssertEqual(l.state.lock, .asam)
        XCTAssertEqual(l.state.support, .auto)
    }

    func testARefusalWhileTheSessionIsOnMakesItOursToEnd() async {
        let os = OS()
        os.on = true
        let key = "mobile.passbook.deviceMode.asamEntered"
        defaults.set(true, forKey: key)
        os.on = false
        let lagged = GuidedAccessLock(defaults: defaults, isOn: { os.on }, session: { enabled, done in
            os.requests.append(enabled)
            if enabled { done(false) } else { os.on = false; done(true) }
        })
        XCTAssertFalse(defaults.bool(forKey: key))
        os.on = true
        let accepted = await lagged.request()
        XCTAssertFalse(accepted)
        XCTAssertTrue(defaults.bool(forKey: key))
        await lagged.end()
        XCTAssertEqual(os.requests, [true, false])
        XCTAssertFalse(os.on)
    }

    func testARefusalWhileTheSessionIsOffLeavesTheFlagFalse() async {
        let os = OS()
        os.accepts = false
        let l = lock(os)
        _ = await l.request()
        XCTAssertFalse(defaults.bool(forKey: "mobile.passbook.deviceMode.asamEntered"))
    }

    func testManualGuidedAccessIsNeverClaimedByARefusal() async {
        let os = OS()
        os.on = true
        os.accepts = false
        let l = lock(os)
        for _ in 0..<3 {
            _ = await l.request()
            XCTAssertFalse(defaults.bool(forKey: "mobile.passbook.deviceMode.asamEntered"))
            XCTAssertEqual(l.state.lock, .guided)
        }
        await l.end()
        XCTAssertEqual(os.requests, [true, true, true])
    }

    func testAStaleFlagDoesNotClaimStaffGuidedAccessAfterASessionOfOurs() async {
        let os = OS()
        let key = "mobile.passbook.deviceMode.asamEntered"
        defaults.set(true, forKey: key)  // ASAM dropped at a reboot; the flag is stale
        let l = lock(os)
        XCTAssertFalse(defaults.bool(forKey: key))
        _ = await l.request()  // accepted: ours, and the stale memory goes
        await l.end()
        os.on = true  // staff start Guided Access
        l.statusChanged()
        os.accepts = false
        _ = await l.request()
        XCTAssertFalse(defaults.bool(forKey: key))
        XCTAssertEqual(l.state.lock, .guided)
    }
}
