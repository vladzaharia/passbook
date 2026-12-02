import XCTest
@testable import PassBookScanner

@MainActor
final class LaunchRouterTests: XCTestCase {
    private let suite = "launch-router-test"
    private let fallback = URL(string: "https://passbook.mobile/scan")!
    private var defaults: UserDefaults!
    private var links: LinkRouter!
    private var router: LaunchRouter!
    private var current: URL?
    private var loads: [URLRequest] = []
    private var scripts: [String] = []
    private var covers = 0
    private var browser: [URL] = []

    override func setUp() async throws {
        defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
        links = LinkRouter()
        links.openBrowser = { [unowned self] in browser.append($0) }
        current = nil
        loads = []
        scripts = []
        covers = 0
        browser = []
        router = LaunchRouter(links: links, defaults: defaults, currentURL: { [unowned self] in current },
                              load: { [unowned self] in loads.append($0) }, evaluate: { [unowned self] in scripts.append($0) },
                              removeCover: { [unowned self] in covers += 1 })
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suite)
    }

    // MARK: cold links

    func testAColdScannerLinkReplacesTheFirstLoadOnce() {
        let link = URL(string: "https://passbook.mobile/scan#pair=ABC")!
        router.coldLink(link)
        XCTAssertEqual(router.launchRequest(fallback: fallback).url, link)
        XCTAssertEqual(router.launchRequest(fallback: fallback).url, fallback)
    }

    func testAColdReturnLinkNeverLoadsOrExchanges() {
        let auth = FakeAuthSession()
        let web = FakeWebPort()
        let handler = SignInHandler(auth: auth, port: web)
        links.signIn = handler
        router.coldLink(URL(string: "https://passbook.mobile/auth/native/return?code=\(String(repeating: "C", count: 43))&state=abc")!)
        XCTAssertEqual(router.launchRequest(fallback: fallback).url, fallback)
        XCTAssertTrue(web.loads.isEmpty)
        XCTAssertTrue(loads.isEmpty)
    }

    func testAColdLinkToAnotherPageOpensTheBrowserAndTheScannerStillLoads() {
        let other = URL(string: "https://passbook.mobile/pass/xyz")!
        router.coldLink(other)
        XCTAssertEqual(browser, [other])
        XCTAssertEqual(router.launchRequest(fallback: fallback).url, fallback)
    }

    func testAColdLinkWinsOverAManagedPairingLink() {
        defaults.set(["pairUrl": "https://passbook.mobile/scan#pair=MDM"], forKey: ManagedConfig.key)
        let link = URL(string: "https://passbook.mobile/scan#pair=LINK")!
        router.coldLink(link)
        XCTAssertEqual(router.launchRequest(fallback: fallback).url, link)
        router.pageFinished()
        XCTAssertNotNil(ManagedConfig.current(defaults).unappliedPair(defaults), "the managed link was not used")
    }

    // MARK: warm links

    func testAWarmScannerLinkLoadsAndDropsTheCover() {
        let link = URL(string: "https://passbook.mobile/scan/desk")!
        router.receiveLink(link)
        XCTAssertEqual(loads.map(\.url), [link])
        XCTAssertEqual(covers, 1)
        XCTAssertTrue(scripts.isEmpty)
    }

    func testALinkThatDiffersOnlyByItsFragmentReloadsThePage() {
        current = URL(string: "https://passbook.mobile/scan")
        router.receiveLink(URL(string: "https://passbook.mobile/scan#pair=ABC")!)
        XCTAssertTrue(loads.isEmpty)
        XCTAssertEqual(scripts.count, 1)
        XCTAssertTrue(scripts[0].contains("location.reload()"))
        XCTAssertTrue(scripts[0].contains("pair=ABC"))
    }

    func testAWarmLinkOnAnotherDocumentLoads() {
        current = URL(string: "https://passbook.mobile/scan/desk")
        router.receiveLink(URL(string: "https://passbook.mobile/scan#pair=ABC")!)
        XCTAssertEqual(loads.count, 1)
        XCTAssertTrue(scripts.isEmpty)
    }

    func testAWarmLinkToAnotherPageOpensTheBrowser() {
        let other = URL(string: "https://passbook.mobile/pass/xyz")!
        router.receiveLink(other)
        XCTAssertEqual(browser, [other])
        XCTAssertTrue(loads.isEmpty)
    }

    // MARK: a link in the middle of a sign-in

    func testAScannerLinkMidFlowEndsTheFlowWhenItsPageStarts() async throws {
        let auth = FakeAuthSession()
        let web = FakeWebPort()
        let emitter = RecordingEmitter()
        let handler = SignInHandler(auth: auth, port: web)
        handler.attach(BridgeContext(emitter: emitter))
        links.signIn = handler
        handler.handle(BridgeMessage(op: "signIn", version: 2, body: ["id": "s1", "next": "/scan"], ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        for _ in 0..<500 where !auth.started { await Task.yield() }
        XCTAssertTrue(handler.inFlight)

        router.receiveLink(URL(string: "https://passbook.mobile/scan/desk")!)
        XCTAssertTrue(handler.inFlight, "the link alone does not end it; the page that starts does")
        handler.pageStarted()
        XCTAssertFalse(handler.inFlight)
        XCTAssertEqual(auth.cancels, 1)
        XCTAssertTrue(emitter.events.isEmpty, "no event for a page that is gone")
        XCTAssertTrue(web.loads.isEmpty)
    }

    func testTheReturnLinkMidFlowFinishesItInsteadOfLoadingAPage() async throws {
        let auth = FakeAuthSession()
        let web = FakeWebPort()
        let emitter = RecordingEmitter()
        let secrets = SignInSecrets.generate()
        let handler = SignInHandler(auth: auth, port: web, makeSecrets: { secrets })
        handler.attach(BridgeContext(emitter: emitter))
        links.signIn = handler
        handler.handle(BridgeMessage(op: "signIn", version: 2, body: ["id": "s1", "next": "/scan"], ready: true, wireVersion: 2, inForeground: true), reply: emitter)
        for _ in 0..<500 where !auth.started { await Task.yield() }
        let task = handler.running
        router.receiveLink(URL(string: "https://passbook.mobile/auth/native/return?code=\(String(repeating: "C", count: 43))&state=\(secrets.state)")!)
        await task?.value
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertTrue(loads.isEmpty)
        XCTAssertEqual(covers, 0)
    }

    // MARK: managed pairing

    func testAManagedPairLinkLoadsOnceAndStaysApplied() {
        defaults.set(["pairUrl": "https://passbook.mobile/scan#pair=MDM"], forKey: ManagedConfig.key)
        let launch = router.launchRequest(fallback: fallback)
        XCTAssertEqual(launch.url?.fragment, "pair=MDM")
        XCTAssertTrue(router.pairPendingMark)
        router.applyManagedPair()
        XCTAssertTrue(loads.isEmpty, "pending launch: not loaded twice")
        router.pageFinished()
        XCTAssertFalse(router.pairPendingMark)
        router.applyManagedPair()
        XCTAssertTrue(loads.isEmpty, "applied: not loaded again")
    }

    func testANewManagedPairLinkWhileRunningLoadsOnceAndRerunsAreIdle() {
        router.pageFinished()
        defaults.set(["pairUrl": "https://passbook.mobile/scan#pair=NEW"], forKey: ManagedConfig.key)
        router.applyManagedPair()
        XCTAssertEqual(loads.count, 1)
        // Any change to the defaults re-runs this; the applied fingerprint stops a second load.
        router.applyManagedPair()
        router.applyManagedPair()
        XCTAssertEqual(loads.count, 1)
    }

    func testSameDocumentIgnoresTheFragmentOnly() {
        let base = URL(string: "https://passbook.mobile/scan?x=1")!
        XCTAssertTrue(LaunchRouter.sameDocument(base, URL(string: "https://passbook.mobile/scan?x=1#pair=A")!))
        XCTAssertFalse(LaunchRouter.sameDocument(base, URL(string: "https://passbook.mobile/scan?x=2#pair=A")!))
        XCTAssertFalse(LaunchRouter.sameDocument(base, URL(string: "https://passbook.mobile/scan/desk")!))
    }
}
