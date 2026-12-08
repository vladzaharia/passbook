import XCTest
@testable import PassBookScanner

@MainActor
final class SignInInterceptTests: XCTestCase {
    private var emitter: RecordingEmitter!
    private var auth: FakeAuthSession!
    private var web: FakeWebPort!
    private var secrets: SignInSecrets!
    private let code = String(repeating: "C", count: 43)
    private let start = "https://passbook.mobile/auth/oidc/start?next=%2Fscan"

    override func setUp() async throws {
        emitter = RecordingEmitter()
        auth = FakeAuthSession()
        web = FakeWebPort()
        var counter: UInt8 = 0
        secrets = SignInSecrets.generate { count in
            counter &+= 1
            return Data(repeating: counter, count: count)
        }
    }

    private func make(endpoints: SignInEndpoints = .canonical, timeout: Duration = .seconds(600), page: String? = "https://passbook.mobile/scan") -> SignInHandler {
        let secrets = secrets!
        let handler = SignInHandler(auth: auth, port: web, endpoints: endpoints, timeout: timeout, makeSecrets: { secrets })
        handler.attach(BridgeContext(emitter: emitter))
        handler.pageURL = { page.flatMap { URL(string: $0) } }
        return handler
    }

    private func message(_ body: [String: Any] = [:]) -> BridgeMessage {
        var fields: [String: Any] = ["version": 2, "op": "signIn", "id": "s1", "next": "/scan"]
        fields.merge(body) { _, new in new }
        return BridgeMessage(op: "signIn", version: 2, body: fields, ready: true, wireVersion: 2, inForeground: true)
    }

    private func returnLink(code: String? = nil, state: String? = nil) -> URL {
        URL(string: "https://passbook.mobile/auth/native/return?code=\(code ?? self.code)&state=\(state ?? secrets.state)")!
    }

    private func navigation(_ url: String, tap: Bool = true, main: Bool = true, newWindow: Bool = false, source: Bool = true) -> NavigationInfo {
        NavigationInfo(url: URL(string: url), isLinkTap: tap, isMainFrameTarget: main && !newWindow, isTargetNil: newWindow, sourceIsMainFrame: source)
    }

    private func ended() -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == "signInEnded" } }

    private func settle() async {
        for _ in 0..<500 where !auth.started { await Task.yield() }
        XCTAssertTrue(auth.started)
    }

    private func yieldUntil(_ condition: () -> Bool) async {
        for _ in 0..<500 where !condition() { await Task.yield() }
    }

    // MARK: intercept by navigation type

    func testEveryNavigationTypeToTheStartPathIsCancelled() {
        let handler = make()
        let cases: [(String, NavigationInfo)] = [
            ("link", navigation(start)),
            ("other: script, redirect, form", navigation(start, tap: false)),
            ("new window", navigation(start, newWindow: true)),
            ("new window, no tap", navigation(start, tap: false, newWindow: true)),
            ("subframe", navigation(start, tap: false, main: false)),
        ]
        for (name, info) in cases {
            XCTAssertEqual(handler.decide(info), .cancel, name)
            handler.teardown()
        }
    }

    func testOnlyAMainFrameSourceOnATrustedPageStartsTheFlow() {
        let handler = make()
        XCTAssertEqual(handler.decide(navigation(start, tap: false)), .cancel)
        XCTAssertTrue(handler.inFlight)
        handler.teardown()

        // The frame that asked is not the main frame.
        XCTAssertEqual(handler.decide(navigation(start, source: false)), .cancel)
        XCTAssertFalse(handler.inFlight)
        XCTAssertFalse(auth.started)

        // The page is not a bridge page (a PassBook subdomain, the redirect host, a look-alike, no page).
        for page in ["https://sub.passbook.mobile/scan", "https://wallet.plrs.im/scan", "https://passbook.mobile./scan", nil] {
            let other = make(page: page)
            XCTAssertEqual(other.decide(navigation(start)), .cancel, page ?? "nil")
            XCTAssertFalse(other.inFlight, page ?? "nil")
        }
        XCTAssertFalse(auth.started)
        XCTAssertTrue(web.cookies.isEmpty)
    }

    func testOtherAddressesAreNotInterceptedByTheHandler() {
        let handler = make()
        for url in ["https://passbook.mobile/scan", "https://passbook.mobile/auth/oidc/callback", "https://passbook.mobile/auth/oidc/start/x",
                    "https://sub.passbook.mobile/auth/oidc/start", "https://example.com/auth/oidc/start"] {
            XCTAssertNil(handler.decide(navigation(url)), url)
        }
        XCTAssertFalse(handler.inFlight)
    }

    // MARK: strict boolean

    func testStepUpIsAStrictBoolean() {
        for value in [1, 0, "true", "1", NSNull()] as [Any] {
            XCTAssertNil(SignInRequest.parse(["id": "a", "next": "/scan", "stepUp": value]), "\(value)")
        }
        XCTAssertNil(SignInRequest.parse(["id": "a", "next": "/scan", "stepUp": false]))
        XCTAssertEqual(SignInRequest.parse(["id": "a", "next": "/scan", "stepUp": true])?.stepUp, true)
        let decoded = try? JSONSerialization.jsonObject(with: Data(#"{"id":"a","next":"/scan","stepUp":1}"#.utf8)) as? [String: Any]
        XCTAssertNil(decoded.flatMap(SignInRequest.parse))
        let decodedTrue = try? JSONSerialization.jsonObject(with: Data(#"{"id":"a","next":"/scan","stepUp":true}"#.utf8)) as? [String: Any]
        XCTAssertEqual(decodedTrue.flatMap(SignInRequest.parse)?.stepUp, true)
    }

    // MARK: NO_BROWSER

    func testNoBrowserCodeWhenThereIsNothingToPresentOn() async throws {
        auth.immediate = .unavailable
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(ended().first?["outcome"] as? String, "unavailable")
        XCTAssertEqual(ended().first?["code"] as? String, "NO_BROWSER")
    }

    func testNoPortReportsUnavailableWithTheCode() {
        let handler = SignInHandler(auth: auth)
        handler.attach(BridgeContext(emitter: emitter))
        handler.handle(message(), reply: emitter)
        XCTAssertEqual(ended().first?["outcome"] as? String, "unavailable")
        XCTAssertEqual(ended().first?["code"] as? String, "NO_BROWSER")
    }

    // MARK: cookie lifetime

    func testTheCookieIsClearedOnceTheExchangeLoadSettles() async throws {
        auth.immediate = .callback(returnLink())
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertEqual(web.clears, 0, "the exchange request still needs it")
        handler.pageStarted()
        handler.pageLoaded()
        await yieldUntil { web.clears > 0 }
        XCTAssertEqual(web.clears, 1)
        handler.pageLoaded()
        handler.pageFailed(NSError(domain: "x", code: 1))
        await Task.yield()
        XCTAssertEqual(web.clears, 1, "once per exchange")
    }

    func testTheCookieIsClearedAfterAFailedExchangeLoad() async throws {
        auth.immediate = .callback(returnLink())
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        handler.pageStarted()
        handler.pageFailed(NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet))
        await yieldUntil { web.clears > 0 }
        XCTAssertEqual(web.clears, 1)
    }

    func testTheCookieIsClearedWhenTheWebContentDiesOrTheSceneEnds() async throws {
        for end in [{ (handler: SignInHandler) in handler.webContentTerminated() }, { $0.teardown() }] {
            web.clears = 0
            auth.immediate = .callback(returnLink())
            let handler = make()
            handler.handle(message(), reply: emitter)
            await handler.running?.value
            end(handler)
            await yieldUntil { web.clears > 0 }
            XCTAssertEqual(web.clears, 1)
        }
    }

    private func exchanging() async -> SignInHandler {
        auth.immediate = .callback(returnLink())
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(web.loads.count, 1)
        return handler
    }

    func testTheDeviceModeSheetDismissLeavesALoadingExchangeAlone() async throws {
        let handler = await exchanging()
        handler.dismissSheet()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(web.clears, 0)
        handler.pageStarted()
        handler.dismissSheet()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(web.clears, 0)
        handler.pageLoaded()
        await yieldUntil { web.clears > 0 }
        XCTAssertEqual(web.clears, 1)
    }

    func testThePageStartAloneDoesNotClearTheExchangeCookie() async throws {
        let handler = await exchanging()
        handler.pageStarted()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(web.clears, 0)
    }

    func testAStalePageEndBeforeTheExchangeStartsDoesNotClearTheCookie() async throws {
        let handler = await exchanging()
        handler.pageLoaded()
        handler.pageFailed(NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled))
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(web.clears, 0)
        handler.pageStarted()
        handler.pageLoaded()
        await yieldUntil { web.clears > 0 }
        XCTAssertEqual(web.clears, 1)
    }

    func testDismissSheetEndsAPendingFlowAndClearsTheCookie() async throws {
        let handler = make()
        handler.handle(message(), reply: emitter)
        await settle()
        handler.dismissSheet()
        await yieldUntil { web.clears > 0 }
        XCTAssertEqual(web.clears, 1)
        XCTAssertEqual(auth.cancels, 1)
        XCTAssertFalse(handler.inFlight)
    }

    func testRealTeardownDuringTheExchangeStillClearsTheCookie() async throws {
        let handler = await exchanging()
        handler.teardown()
        await yieldUntil { web.clears > 0 }
        XCTAssertEqual(web.clears, 1)
    }

    func testAPageLoadWithNoExchangeClearsNothing() async throws {
        let handler = make()
        handler.pageLoaded()
        handler.pageFailed(NSError(domain: "x", code: 1))
        await Task.yield()
        XCTAssertEqual(web.clears, 0)
    }

    // MARK: race

    func testTheSessionCallbackAndTheReturnLinkFinishOnce() async throws {
        let handler = make()
        handler.handle(message(), reply: emitter)
        await settle()
        let task = handler.running
        auth.complete(.callback(returnLink()))
        handler.completeFromLink(returnLink())
        handler.completeFromLink(returnLink())
        await task?.value
        await Task.yield()
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertTrue(ended().isEmpty)
        XCTAssertFalse(handler.inFlight)
    }

    func testTheReturnLinkFirstThenTheSessionCallbackFinishesOnce() async throws {
        let handler = make()
        handler.handle(message(), reply: emitter)
        await settle()
        let task = handler.running
        handler.completeFromLink(returnLink())
        auth.complete(.callback(returnLink()))
        await task?.value
        await Task.yield()
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertTrue(ended().isEmpty)
        XCTAssertEqual(auth.cancels, 1)
    }

    // MARK: state and code in the return link

    func testDuplicateAndEmptyStateAreNotAccepted() {
        let endpoints = SignInEndpoints.canonical
        let base = "https://passbook.mobile/auth/native/return"
        func parse(_ query: String) -> SignInEndpoints.Return { endpoints.parseReturn(URL(string: "\(base)?\(query)")!, state: secrets.state) }
        XCTAssertEqual(parse("code=\(code)&state="), .stateMismatch)
        XCTAssertEqual(parse("code=\(code)"), .stateMismatch)
        XCTAssertEqual(parse("code=\(code)&state=&state=\(secrets.state)"), .stateMismatch, "the first value counts")
        XCTAssertEqual(parse("code=\(code)&state=\(secrets.state)&state=other"), .code(code))
        XCTAssertEqual(parse("code=\(code)&code=\(String(repeating: "D", count: 43))&state=\(secrets.state)"), .code(code))
        XCTAssertEqual(parse("state=\(secrets.state)"), .unverified)
        XCTAssertEqual(parse("code=&state=\(secrets.state)"), .unverified)
    }

    func testReturnLinkHostsAreExact() {
        let query = "code=\(code)&state=\(secrets.state)"
        func parse(_ url: String) -> SignInEndpoints.Return { SignInEndpoints.canonical.parseReturn(URL(string: url)!, state: secrets.state) }
        XCTAssertEqual(parse("https://PassBook.Mobile/auth/native/return?\(query)"), .code(code))
        XCTAssertEqual(parse("https://passbook.mobile:443/auth/native/return?\(query)"), .code(code))
        for url in ["https://passbook.mobile./auth/native/return?\(query)", "https://xn--passbook-mobile.example/auth/native/return?\(query)",
                    "https://passbook.mobile.evil.example/auth/native/return?\(query)", "https://user@passbook.mobile/auth/native/return?\(query)",
                    "https://passbook.mobile/auth/native/return/?\(query)", "https://passbook.mobile/auth/native/return/x?\(query)",
                    "https://sub.passbook.mobile/auth/native/return?\(query)", "https://wallet.plrs.im/auth/native/return?\(query)"] {
            XCTAssertEqual(parse(url), .unverified, url)
        }
    }

    // MARK: secrets stay out of events

    func testNoSecretReachesAnyBridgeEvent() async throws {
        let wrongState = String(repeating: "w", count: 22)
        let shortCode = "short"
        let results: [AuthSessionResult] = [
            .callback(returnLink(state: wrongState)), .callback(returnLink(code: shortCode)), .callback(URL(string: "https://evil.example/?code=\(code)&state=\(secrets.state)")!),
            .cancelled, .failed, .unavailable,
        ]
        for result in results {
            emitter.events.removeAll()
            auth.immediate = result
            let handler = make()
            handler.handle(message(), reply: emitter)
            await handler.running?.value
            XCTAssertEqual(ended().count, 1)
            assertNoSecret(in: emitter.events)
        }
        // A timeout and a refused second request.
        emitter.events.removeAll()
        auth.immediate = nil
        let slow = make(timeout: .milliseconds(10))
        slow.handle(message(), reply: emitter)
        slow.handle(message(["id": "second"]), reply: emitter)
        await slow.running?.value
        XCTAssertEqual(ended().count, 2)
        assertNoSecret(in: emitter.events)
        // The success path sends nothing.
        emitter.events.removeAll()
        auth.immediate = .callback(returnLink())
        let ok = make()
        ok.handle(message(), reply: emitter)
        await ok.running?.value
        XCTAssertTrue(emitter.events.isEmpty)
    }

    private func assertNoSecret(in events: [[String: Any]], _ line: UInt = #line) {
        let text = String(describing: events)
        for value in [code, secrets.verifier, secrets.binding, secrets.state, secrets.challenge, secrets.bindHash, "wwwwwwwwww"] {
            XCTAssertFalse(text.contains(value), "an event carries a secret", line: line)
        }
    }

    // MARK: endpoints follow the web view's origin

    func testEndpointsFollowTheDebugOrigin() throws {
        let origin = try XCTUnwrap(WebOrigin(url: URL(string: "http://localhost:8787/scan")!))
        let endpoints = SignInEndpoints.active(debugOrigin: origin)
        XCTAssertEqual(endpoints.origin.absoluteString, "http://localhost:8787")
        XCTAssertEqual(endpoints.host, "localhost")
        let request = SignInRequest(id: "a", next: "/scan", stepUp: false, promptLogin: false)
        XCTAssertTrue(endpoints.startURL(request, secrets: secrets).absoluteString.hasPrefix("http://localhost:8787/auth/native/start?"))
        XCTAssertEqual(endpoints.exchangeRequest(code: code, verifier: secrets.verifier).url?.absoluteString, "http://localhost:8787/auth/native/exchange")
        let link = URL(string: "http://localhost:8787/auth/native/return?code=\(code)&state=\(secrets.state)")!
        XCTAssertEqual(endpoints.parseReturn(link, state: secrets.state), .code(code))
        XCTAssertEqual(endpoints.parseReturn(returnLink(), state: secrets.state), .unverified)
        XCTAssertEqual(endpoints.parseReturn(URL(string: "http://localhost/auth/native/return?code=\(code)&state=\(secrets.state)")!, state: secrets.state), .unverified)
        XCTAssertEqual(SignInEndpoints.active(debugOrigin: nil).origin, SignInEndpoints.canonical.origin)
        XCTAssertEqual(SignInEndpoints.canonical.origin.absoluteString, "https://passbook.mobile")
        let v6 = SignInEndpoints.active(debugOrigin: WebOrigin(url: URL(string: "http://[::1]:8787/")!))
        XCTAssertEqual(v6.origin.absoluteString, "http://[::1]:8787")
    }

    func testAFlowOnTheDebugOriginUsesItForTheSessionAndTheExchange() async throws {
        let origin = try XCTUnwrap(WebOrigin(url: URL(string: "http://localhost:8787")!))
        let link = URL(string: "http://localhost:8787/auth/native/return?code=\(code)&state=\(secrets.state)")!
        auth.immediate = .callback(link)
        let handler = make(endpoints: .active(debugOrigin: origin), page: "http://localhost:8787/scan")
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(auth.callbackHost, "localhost")
        XCTAssertEqual(auth.urls.first?.host, "localhost")
        XCTAssertEqual(auth.urls.first?.port, 8787)
        XCTAssertEqual(web.loads.first?.url?.absoluteString, "http://localhost:8787/auth/native/exchange")
    }
}
