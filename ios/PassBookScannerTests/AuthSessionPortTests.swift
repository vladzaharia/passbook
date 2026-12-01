import AuthenticationServices
import WebKit
import XCTest
@testable import PassBookScanner

@MainActor
final class AuthSessionPortTests: XCTestCase {
    private func store() -> (WKWebView, WebViewSignInPort) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: .zero, configuration: config)
        return (webView, WebViewSignInPort(webView: webView, endpoints: .canonical))
    }

    // MARK: binding cookie

    func testTheBindingCookieIsSecureHttpOnlyLaxHostOnlyAndShortLived() throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let cookie = try XCTUnwrap(WebViewSignInPort.bindingCookie("value", endpoints: .canonical, now: now))
        XCTAssertEqual(cookie.name, "__Host-wallet_native")
        XCTAssertEqual(cookie.value, "value")
        XCTAssertTrue(cookie.isSecure)
        XCTAssertTrue(cookie.isHTTPOnly)
        XCTAssertEqual(cookie.sameSitePolicy, .sameSiteLax)
        XCTAssertEqual(cookie.path, "/")
        XCTAssertEqual(cookie.domain, "passbook.mobile")
        XCTAssertFalse(cookie.domain.hasPrefix("."), "host-only: no leading dot")
        XCTAssertFalse(cookie.isSessionOnly)
        XCTAssertEqual(cookie.expiresDate, now.addingTimeInterval(300))
    }

    func testTheBindingCookieFollowsTheEndpointOrigin() throws {
        let origin = try XCTUnwrap(WebOrigin(url: URL(string: "http://localhost:8787")!))
        let cookie = try XCTUnwrap(WebViewSignInPort.bindingCookie("v", endpoints: .active(debugOrigin: origin), now: Date()))
        XCTAssertEqual(cookie.domain, "localhost")
        XCTAssertEqual(cookie.path, "/")
    }

    func testTheCookieKeepsItsPropertiesInTheWebViewsStore() async throws {
        let (webView, port) = store()
        let stored = await port.setBindingCookie("value")
        XCTAssertTrue(stored)
        let cookies = await webView.configuration.websiteDataStore.httpCookieStore.allCookies()
        let cookie = try XCTUnwrap(cookies.first { $0.name == "__Host-wallet_native" })
        XCTAssertEqual(cookie.value, "value")
        XCTAssertTrue(cookie.isSecure)
        XCTAssertTrue(cookie.isHTTPOnly)
        XCTAssertEqual(cookie.sameSitePolicy, .sameSiteLax)
        XCTAssertEqual(cookie.path, "/")
        XCTAssertFalse(cookie.domain.hasPrefix("."))
        let expires = try XCTUnwrap(cookie.expiresDate)
        XCTAssertLessThan(expires.timeIntervalSinceNow, 301)
        XCTAssertGreaterThan(expires.timeIntervalSinceNow, 250)
    }

    func testClearingDropsOnlyTheBindingCookie() async throws {
        let (webView, port) = store()
        let jar = webView.configuration.websiteDataStore.httpCookieStore
        let other = try XCTUnwrap(HTTPCookie(properties: [.name: "wallet_session", .value: "s", .path: "/", .originURL: URL(string: "https://passbook.mobile")!]))
        await jar.setCookie(other)
        _ = await port.setBindingCookie("value")
        await port.clearBindingCookie()
        let names = await jar.allCookies().map(\.name)
        XCTAssertEqual(names, ["wallet_session"])
    }

    func testWithoutAWebViewNothingIsStored() async {
        let port = WebViewSignInPort(webView: nil)
        let stored = await port.setBindingCookie("value")
        XCTAssertFalse(stored)
    }

    // MARK: system auth session

    func testSessionResultsMapToTheFlowsOutcomes() {
        let link = URL(string: "https://passbook.mobile/auth/native/return?code=x&state=y")!
        XCTAssertEqual(SystemAuthSession.result(link: link, error: nil), .callback(link))
        XCTAssertEqual(SystemAuthSession.result(link: link, error: ASWebAuthenticationSessionError(.canceledLogin)), .callback(link))
        XCTAssertEqual(SystemAuthSession.result(link: nil, error: ASWebAuthenticationSessionError(.canceledLogin)), .cancelled)
        XCTAssertEqual(SystemAuthSession.result(link: nil, error: ASWebAuthenticationSessionError(.presentationContextNotProvided)), .failed)
        XCTAssertEqual(SystemAuthSession.result(link: nil, error: ASWebAuthenticationSessionError(.presentationContextInvalid)), .failed)
        XCTAssertEqual(SystemAuthSession.result(link: nil, error: NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)), .failed)
        XCTAssertEqual(SystemAuthSession.result(link: nil, error: nil), .failed)
    }

    func testTheSessionIsEphemeralAndWaitsForTheHttpsReturnLink() {
        let session = SystemAuthSession.makeSession(url: URL(string: "https://passbook.mobile/auth/native/start")!,
                                                    callbackHost: "passbook.mobile", callbackPath: "/auth/native/return") { _, _ in }
        XCTAssertTrue(session.prefersEphemeralWebBrowserSession)
    }

    func testNoWindowMeansUnavailable() async {
        let session = SystemAuthSession(window: { nil })
        let result = await session.run(url: URL(string: "https://passbook.mobile/auth/native/start")!,
                                       callbackHost: "passbook.mobile", callbackPath: "/auth/native/return")
        XCTAssertEqual(result, .unavailable)
    }
}
