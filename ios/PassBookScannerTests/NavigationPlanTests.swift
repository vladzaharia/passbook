import XCTest
@testable import PassBookScanner

final class NavigationPlanTests: XCTestCase {
    private let scan = URL(string: "https://passbook.mobile/scan")!
    private let logout = "https://id.plrs.im/application/o/passbook/end-session/?post_logout_redirect_uri=https%3A%2F%2Fpassbook.mobile%2Flogin"

    private func info(_ url: String, tap: Bool = false, main: Bool = true, newWindow: Bool = false, source: Bool = true) -> NavigationInfo {
        NavigationInfo(url: URL(string: url), isLinkTap: tap, isMainFrameTarget: main && !newWindow, isTargetNil: newWindow,
                       sourceIsMainFrame: source)
    }

    private func plan(_ info: NavigationInfo, routed: NavigationPolicy.Decision? = nil) -> NavigationPolicy.Plan {
        NavigationPolicy.plan(info, routed: routed, scan: scan, debugOrigin: nil)
    }

    // MARK: issuer

    func testIssuerHostsMatchWholeLabelsOnly() {
        for url in ["https://id.plrs.im/x", "https://ID.PLRS.IM/x", "https://id.plrs.im./x", "https://sub.id.plrs.im/x",
                    "http://id.plrs.im/x", "https://id.plrs.im:8443/x"] {
            XCTAssertTrue(NavigationPolicy.isIssuer(URL(string: url)), url)
        }
        for url in ["https://plrs.im/x", "https://evilid.plrs.im/x", "https://id.plrs.im.evil.example/x",
                    "https://xn--id-plrs.im/x", "https://xn--d-plrs-xxa.im/x", "https://passbook.mobile/id.plrs.im",
                    "https://passbook.mobile/?u=id.plrs.im", "https://user@passbook.mobile/"] {
            XCTAssertFalse(NavigationPolicy.isIssuer(URL(string: url)), url)
        }
        // A look-alike label, whatever way the URL type spells it, is not the issuer.
        XCTAssertFalse(NavigationPolicy.isIssuer(URL(string: "https://\u{456}d.plrs.im/x")))
        XCTAssertFalse(NavigationPolicy.isIssuer(nil))
    }

    func testIssuerIsCancelledOnEveryNavigationType() {
        let target = URL(string: "https://passbook.mobile/login")!
        let cases: [(String, NavigationInfo)] = [
            ("link", info(logout, tap: true)),
            ("other", info(logout)),
            ("new window", info(logout, tap: true, newWindow: true)),
            ("untrusted source", info(logout, source: false)),
        ]
        for (name, navigation) in cases { XCTAssertEqual(plan(navigation), .load(target), name) }
        XCTAssertEqual(plan(info(logout, main: false)), .cancel, "subframe")
    }

    func testIssuerIsNeverHandedToTheBrowser() {
        for url in ["https://id.plrs.im/", "https://id.plrs.im/application/o/authorize/?client_id=x",
                    "https://id.plrs.im./login", "https://ID.plrs.im/x"] {
            for navigation in [info(url, tap: true), info(url), info(url, tap: true, newWindow: true)] {
                let result = plan(navigation)
                XCTAssertEqual(result, .refuse, url)
                if case .openExternally = result { XCTFail("opened outside: \(url)") }
            }
        }
        XCTAssertEqual(NavigationPolicy.decide(url: URL(string: "https://id.plrs.im/"), isMainFrame: true, debugOrigin: nil), .cancel)
        XCTAssertEqual(NavigationPolicy.decide(url: URL(string: "https://id.plrs.im/"), isMainFrame: false, isTargetFrameNil: true,
                                               isLinkTap: true, debugOrigin: nil), .cancel)
    }

    func testIssuerCancelWinsOverAHandlerAllow() {
        XCTAssertEqual(plan(info(logout), routed: .allow), .load(URL(string: "https://passbook.mobile/login")!))
        XCTAssertEqual(plan(info("https://id.plrs.im/x"), routed: .allow), .refuse)
    }

    func testLogoutLandsOnThePostLogoutAddressOrTheScanner() {
        func target(_ query: String) -> URL? {
            NavigationPolicy.logoutTarget(for: URL(string: "https://id.plrs.im/end-session/?\(query)")!, scan: scan, debugOrigin: nil)
        }
        XCTAssertEqual(target("post_logout_redirect_uri=https%3A%2F%2Fpassbook.mobile%2Fscan%23pair%3Dx")?.absoluteString,
                       "https://passbook.mobile/scan#pair=x")
        XCTAssertEqual(target("post_logout_redirect_uri=https%3A%2F%2Fevil.example%2F"), scan)
        XCTAssertEqual(target("post_logout_redirect_uri=http%3A%2F%2Fpassbook.mobile%2Fscan"), scan)
        XCTAssertEqual(target("post_logout_redirect_uri=https%3A%2F%2Fid.plrs.im%2Fagain"), scan)
        XCTAssertEqual(target("post_logout_redirect_uri="), scan)
        XCTAssertNil(target("client_id=x"))
    }

    func testLogoutAddressOnTheDebugOriginLoads() throws {
        let origin = try XCTUnwrap(WebOrigin(url: URL(string: "http://localhost:8787")!))
        let url = URL(string: "https://id.plrs.im/end?post_logout_redirect_uri=http%3A%2F%2Flocalhost%3A8787%2Flogin")!
        XCTAssertEqual(NavigationPolicy.logoutTarget(for: url, scan: scan, debugOrigin: origin)?.absoluteString, "http://localhost:8787/login")
        XCTAssertEqual(NavigationPolicy.logoutTarget(for: url, scan: scan, debugOrigin: nil), scan)
    }

    // MARK: everything else

    func testPassBookPagesAllowAndOutsideLinksOpenOutside() {
        XCTAssertEqual(plan(info("https://passbook.mobile/scan")), .allow)
        XCTAssertEqual(plan(info("https://example.com/x", tap: true)), .openExternally(URL(string: "https://example.com/x")!))
        XCTAssertEqual(plan(info("javascript:alert(1)")), .refuse)
        XCTAssertEqual(plan(info("https://example.com/x", main: false)), .cancel)
        XCTAssertEqual(plan(info("https://challenges.cloudflare.com/x", main: false)), .allow)
    }

    func testHttpToAnAppHostUpgrades() {
        XCTAssertEqual(plan(info("http://passbook.mobile/scan")), .load(URL(string: "https://passbook.mobile/scan")!))
        XCTAssertEqual(plan(info("http://passbook.mobile/scan", main: false)), .cancel)
    }

    func testNewWindowsLoadInPlaceOrOpenOutside() {
        XCTAssertEqual(plan(info("https://passbook.mobile/help", tap: true, newWindow: true)), .load(URL(string: "https://passbook.mobile/help")!))
        XCTAssertEqual(plan(info("https://example.com/", tap: true, newWindow: true)), .openExternally(URL(string: "https://example.com/")!))
        XCTAssertEqual(plan(info("https://example.com/", tap: false, newWindow: true)), .cancel)
        XCTAssertEqual(plan(info("http://passbook.mobile/help", tap: true, newWindow: true)), .cancel)
    }

    func testAHandlerVerdictComesBeforeThePolicy() {
        XCTAssertEqual(plan(info("https://passbook.mobile/auth/oidc/start", tap: true), routed: .cancel), .cancel)
        XCTAssertEqual(plan(info("https://passbook.mobile/auth/oidc/start", newWindow: true), routed: .cancel), .cancel)
        XCTAssertEqual(plan(info("https://passbook.mobile/x"), routed: .allow), .allow)
    }

    func testLookAlikeAndTrailingDotHostsAreNotPassBookPages() {
        for url in ["https://passbook.mobile./scan", "https://passbook.mobile.evil.example/scan", "https://evilpassbook.mobile/scan",
                    "https://xn--passbook-mobile.example/scan", "https://\u{440}assbook.mobile/scan", "https://user@passbook.mobile/scan"] {
            XCTAssertFalse(NavigationPolicy.isBridgeURL(URL(string: url)), url)
            XCTAssertNil(OidcStartLink.request(for: URL(string: url.replacingOccurrences(of: "/scan", with: "/auth/oidc/start"))), url)
        }
    }
}
