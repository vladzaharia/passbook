import XCTest
@testable import PassBookScanner

final class LinkRouteTests: XCTestCase {
    private func route(_ url: String, debug: WebOrigin? = nil) -> LinkRoute {
        LinkRoute.resolve(URL(string: url)!, debugOrigin: debug)
    }

    func testScannerLinksOnTheCanonicalHostLoadInApp() {
        for url in ["https://passbook.mobile/scan", "https://passbook.mobile/scan#pair=ABC123", "https://passbook.mobile/scan/x?a=1",
                    "https://passbook.mobile:443/scan", "https://PassBook.Mobile/scan"] {
            XCTAssertEqual(route(url), .scanner(URL(string: url)!), url)
        }
    }

    func testThePairLinkKeepsItsFragment() {
        guard case .scanner(let url) = route("https://passbook.mobile/scan#pair=ABC123") else { return XCTFail() }
        XCTAssertEqual(url.fragment, "pair=ABC123")
    }

    func testTheReturnLinkBelongsToSignIn() {
        let url = "https://passbook.mobile/auth/native/return?code=a&state=b"
        XCTAssertEqual(route(url), .signInReturn(URL(string: url)!))
    }

    func testEverythingElseOpensInTheBrowser() {
        for url in ["https://passbook.mobile/admin", "https://passbook.mobile/scanner", "https://passbook.mobile/scanx",
                    "https://passbook.mobile/auth/native/exchange", "https://passbook.mobile/",
                    "https://app.passbook.mobile/scan", "https://wallet.plrs.im/scan", "https://example.com/scan",
                    "https://passbook.mobile.evil.example/scan", "https://passbook.mobile:8443/scan",
                    "http://passbook.mobile/scan"] {
            XCTAssertEqual(route(url), .browser(URL(string: url)!), url)
        }
    }

    func testLinksWithCredentialsAndOtherSchemesAreDropped() {
        XCTAssertEqual(route("https://u:p@passbook.mobile/scan"), .ignore)
        XCTAssertEqual(route("passbook://scan"), .ignore)
        XCTAssertEqual(route("javascript:alert(1)"), .ignore)
        XCTAssertEqual(route("mailto:a@b.c"), .ignore)
    }

    func testTheDebugOriginRoutesLikeTheCanonicalHost() {
        let local = WebOrigin(url: URL(string: "http://localhost:5391")!)
        XCTAssertEqual(route("http://localhost:5391/scan#pair=A", debug: local), .scanner(URL(string: "http://localhost:5391/scan#pair=A")!))
        XCTAssertEqual(route("http://localhost:5391/scan"), .browser(URL(string: "http://localhost:5391/scan")!))
    }

    func testColdStartLoadsOnlyScannerLinks() {
        XCTAssertEqual(LinkRouter.coldStart(URL(string: "https://passbook.mobile/scan#pair=A")), URL(string: "https://passbook.mobile/scan#pair=A"))
        XCTAssertNil(LinkRouter.coldStart(URL(string: "https://passbook.mobile/auth/native/return?code=a&state=b")))
        XCTAssertNil(LinkRouter.coldStart(URL(string: "https://example.com/scan")))
        XCTAssertNil(LinkRouter.coldStart(nil))
    }

    @MainActor
    func testWarmLinksActOnTheirRoute() {
        let router = LinkRouter()
        var scanner: [URL] = []
        var browser: [URL] = []
        router.openScanner = { scanner.append($0) }
        router.openBrowser = { browser.append($0) }
        router.receive(URL(string: "https://passbook.mobile/scan#pair=A")!)
        router.receive(URL(string: "https://example.com/x")!)
        router.receive(URL(string: "https://passbook.mobile/auth/native/return?code=a&state=b")!)
        router.receive(URL(string: "passbook://x")!)
        XCTAssertEqual(scanner.map(\.absoluteString), ["https://passbook.mobile/scan#pair=A"])
        XCTAssertEqual(browser.map(\.absoluteString), ["https://example.com/x"])
    }
}

final class ManagedConfigTests: XCTestCase {
    private func parse(_ values: [String: Any]?) -> ManagedConfig { ManagedConfig.parse(values, debugOrigin: nil) }

    func testValidStartAndPairUrlsAreAccepted() {
        let config = parse(["startUrl": "https://passbook.mobile/scan", "pairUrl": "https://passbook.mobile/scan#pair=ABC"])
        XCTAssertEqual(config.startURL?.absoluteString, "https://passbook.mobile/scan")
        XCTAssertEqual(config.pairURL?.absoluteString, "https://passbook.mobile/scan#pair=ABC")
    }

    func testUntrustedOrWrongShapedValuesAreDropped() {
        let config = parse([
            "startUrl": "https://evil.example/scan",
            "pairUrl": "https://passbook.mobile/scan",
        ])
        XCTAssertNil(config.startURL)
        XCTAssertNil(config.pairURL)
        for bad in ["http://passbook.mobile/scan", "https://passbook.mobile/admin", "https://app.passbook.mobile/scan",
                    "https://passbook.mobile@evil.example/scan", "passbook://scan", "not a url", "",
                    "https://passbook.mobile/auth/native/return?code=a&state=b"] {
            XCTAssertNil(parse(["startUrl": bad]).startURL, bad)
        }
        XCTAssertNil(parse(["pairUrl": "https://passbook.mobile/scan#pair="]).pairURL)
        XCTAssertNil(parse(["pairUrl": "https://passbook.mobile/scan#other=x"]).pairURL)
    }

    func testWrongTypesAndMissingConfigGiveDefaults() {
        XCTAssertEqual(parse(nil), ManagedConfig())
        XCTAssertTrue(parse(["dedicated": true]).dedicated)
        XCTAssertFalse(parse(["dedicated": "true"]).dedicated)
        XCTAssertEqual(parse(["startUrl": 3, "pairUrl": ["x"]]), ManagedConfig())
        XCTAssertNil(parse(["startUrl": String(repeating: "a", count: 600)]).startURL)
    }

    func testAPairLinkAppliesOncePerValueAndTheLinkIsNotStored() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "managed-config-test"))
        defaults.removePersistentDomain(forName: "managed-config-test")
        defer { defaults.removePersistentDomain(forName: "managed-config-test") }
        let config = parse(["pairUrl": "https://passbook.mobile/scan#pair=SECRETCODE"])
        XCTAssertNotNil(config.unappliedPair(defaults))
        config.markPairApplied(defaults)
        XCTAssertNil(config.unappliedPair(defaults))
        XCTAssertFalse(defaults.dictionaryRepresentation().values.contains { "\($0)".contains("SECRETCODE") })
        XCTAssertNotNil(parse(["pairUrl": "https://passbook.mobile/scan#pair=OTHER"]).unappliedPair(defaults))
    }

    func testLaunchPicksLinkThenNewPairThenStartThenDefault() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "managed-launch-test"))
        defaults.removePersistentDomain(forName: "managed-launch-test")
        defer { defaults.removePersistentDomain(forName: "managed-launch-test") }
        let fallback = URL(string: "https://passbook.mobile/scan")!
        let link = URL(string: "https://passbook.mobile/scan#pair=LINK")!
        let config = parse(["startUrl": "https://passbook.mobile/scan/desk", "pairUrl": "https://passbook.mobile/scan#pair=MDM"])
        XCTAssertEqual(ManagedConfig.launchURL(link: link, config: config, defaults: defaults, fallback: fallback).url, link)
        let pair = ManagedConfig.launchURL(link: nil, config: config, defaults: defaults, fallback: fallback)
        XCTAssertEqual(pair.url.fragment, "pair=MDM")
        XCTAssertTrue(pair.appliedPair)
        config.markPairApplied(defaults)
        XCTAssertEqual(ManagedConfig.launchURL(link: nil, config: config, defaults: defaults, fallback: fallback).url.path, "/scan/desk")
        XCTAssertEqual(ManagedConfig.launchURL(link: nil, config: ManagedConfig(), defaults: defaults, fallback: fallback).url, fallback)
    }
}
