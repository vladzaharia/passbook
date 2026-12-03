import XCTest
@testable import PassBookScanner

@MainActor
final class FakeAuthSession: AuthSessionRunning {
    var urls: [URL] = []
    var callbackHost: String?
    var callbackPath: String?
    var cancels = 0
    /// Answers immediately when set; otherwise `run` waits for `complete`.
    var immediate: AuthSessionResult?
    private var pending: CheckedContinuation<AuthSessionResult, Never>?
    var order: ((String) -> Void)?

    var started: Bool { !urls.isEmpty }

    func run(url: URL, callbackHost: String, callbackPath: String) async -> AuthSessionResult {
        urls.append(url)
        self.callbackHost = callbackHost
        self.callbackPath = callbackPath
        order?("auth")
        if let immediate { return immediate }
        return await withCheckedContinuation { pending = $0 }
    }

    func cancel() {
        cancels += 1
        complete(.cancelled)
    }

    func complete(_ result: AuthSessionResult) {
        let continuation = pending
        pending = nil
        continuation?.resume(returning: result)
    }
}

@MainActor
final class FakeWebPort: SignInWebPort {
    var cookies: [String] = []
    var clears = 0
    var loads: [URLRequest] = []
    var cookieOK = true
    var order: ((String) -> Void)?

    func setBindingCookie(_ value: String) async -> Bool {
        order?("cookie")
        if cookieOK { cookies.append(value) }
        return cookieOK
    }
    func clearBindingCookie() async { clears += 1 }
    func load(_ request: URLRequest) { loads.append(request) }
}

@MainActor
final class SignInHandlerTests: XCTestCase {
    private var emitter: RecordingEmitter!
    private var auth: FakeAuthSession!
    private var web: FakeWebPort!
    private var secrets: SignInSecrets!
    private let code = String(repeating: "C", count: 43)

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

    private func make(timeout: Duration = .seconds(600)) -> SignInHandler {
        let secrets = secrets!
        let handler = SignInHandler(auth: auth, port: web, timeout: timeout, makeSecrets: { secrets })
        handler.attach(BridgeContext(emitter: emitter))
        return handler
    }

    private func message(_ body: [String: Any] = [:], ready: Bool = true) -> BridgeMessage {
        var fields: [String: Any] = ["version": 2, "op": "signIn", "id": "s1", "next": "/scan"]
        fields.merge(body) { _, new in new }
        return BridgeMessage(op: "signIn", version: 2, body: fields, ready: ready, wireVersion: 2, inForeground: true)
    }

    private func returnLink(code: String? = nil, state: String? = nil, path: String = "/auth/native/return",
                            host: String = "passbook.mobile") -> URL {
        URL(string: "https://\(host)\(path)?code=\(code ?? self.code)&state=\(state ?? secrets.state)")!
    }

    private func settle(_ handler: SignInHandler, _ file: StaticString = #filePath, _ line: UInt = #line) async {
        for _ in 0..<500 where !auth.started { await Task.yield() }
        XCTAssertTrue(auth.started, file: file, line: line)
    }

    private func ended() -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == "signInEnded" } }

    // MARK: handshake

    func testClaimsSignInAndAdvertisesNativeSignIn() {
        let handler = make()
        XCTAssertEqual(handler.ops, ["signIn"])
        XCTAssertEqual(handler.features, ["nativeSignIn"])
    }

    // MARK: happy path

    func testHappyPathSetsTheCookieThenOpensTheSessionThenExchangesInTheWebView() async throws {
        var steps: [String] = []
        web.order = { steps.append($0) }
        auth.order = { steps.append($0) }
        auth.immediate = .callback(returnLink())
        let handler = make()
        handler.handle(message(), reply: emitter)
        XCTAssertTrue(handler.inFlight)
        await handler.running?.value
        XCTAssertEqual(steps, ["cookie", "auth"])
        XCTAssertEqual(web.cookies, [secrets.binding])
        XCTAssertEqual(auth.callbackHost, "passbook.mobile")
        XCTAssertEqual(auth.callbackPath, "/auth/native/return")
        let start = try XCTUnwrap(URLComponents(url: auth.urls[0], resolvingAgainstBaseURL: false))
        XCTAssertEqual(start.path, "/auth/native/start")
        let query = Dictionary(uniqueKeysWithValues: (start.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        XCTAssertEqual(query["challenge"], secrets.challenge)
        XCTAssertEqual(query["state"], secrets.state)
        XCTAssertEqual(query["bind"], secrets.bindHash)
        XCTAssertEqual(query["platform"], "ios")
        XCTAssertEqual(query["next"], "/scan")
        XCTAssertNil(query["step_up"])
        XCTAssertFalse(auth.urls[0].absoluteString.contains(secrets.verifier))
        XCTAssertFalse(auth.urls[0].absoluteString.contains(secrets.binding))
        // The exchange: one POST, the code and verifier in the body, no other header than the form type.
        let request = try XCTUnwrap(web.loads.first)
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "https://passbook.mobile/auth/native/exchange")
        XCTAssertEqual(request.httpBody.flatMap { String(data: $0, encoding: .utf8) }, "code=\(code)&verifier=\(secrets.verifier)")
        XCTAssertEqual(request.allHTTPHeaderFields, ["Content-Type": "application/x-www-form-urlencoded"])
        XCTAssertTrue(ended().isEmpty)
        XCTAssertFalse(handler.inFlight)
        XCTAssertEqual(web.clears, 0)
    }

    func testStepUpAndPromptAreForwarded() async throws {
        auth.immediate = .cancelled
        let handler = make()
        handler.handle(message(["stepUp": true, "prompt": "login", "next": "/admin/scanning?x=1&y=2"]), reply: emitter)
        await handler.running?.value
        let query = try XCTUnwrap(URLComponents(url: auth.urls[0], resolvingAgainstBaseURL: false)?.queryItems)
        XCTAssertEqual(query.first { $0.name == "step_up" }?.value, "1")
        XCTAssertEqual(query.first { $0.name == "prompt" }?.value, "login")
        XCTAssertEqual(query.first { $0.name == "next" }?.value, "/admin/scanning?x=1&y=2")
        XCTAssertTrue(auth.urls[0].absoluteString.contains("next=%2Fadmin%2Fscanning%3Fx%3D1%26y%3D2"))
    }

    // MARK: ending without a session

    func testCancelReportsCancelledAndDropsTheCookie() async throws {
        auth.immediate = .cancelled
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        let event = try XCTUnwrap(ended().first)
        XCTAssertEqual(event["id"] as? String, "s1")
        XCTAssertEqual(event["outcome"] as? String, "cancelled")
        XCTAssertNil(event["code"])
        XCTAssertEqual(web.clears, 1)
        XCTAssertTrue(web.loads.isEmpty)
        XCTAssertFalse(handler.inFlight)
    }

    func testSessionErrorReportsFailed() async throws {
        auth.immediate = .failed
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(ended().first?["outcome"] as? String, "failed")
        XCTAssertEqual(web.clears, 1)
        XCTAssertTrue(web.loads.isEmpty)
    }

    func testNoWindowReportsUnavailable() async throws {
        auth.immediate = .unavailable
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(ended().first?["outcome"] as? String, "unavailable")
    }

    func testCookieFailureReportsFailedWithoutOpeningTheSession() async throws {
        web.cookieOK = false
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertFalse(auth.started)
        XCTAssertEqual(ended().first?["outcome"] as? String, "failed")
    }

    func testTimeoutCancelsTheSessionAndReportsFailed() async throws {
        let handler = make(timeout: .milliseconds(10))
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(auth.cancels, 1)
        XCTAssertEqual(ended().first?["outcome"] as? String, "failed")
        XCTAssertNil(ended().first?["code"])
        XCTAssertFalse(handler.inFlight)
    }

    // MARK: the return link

    func testAnotherStateIsRefusedAndNothingIsExchanged() async throws {
        auth.immediate = .callback(returnLink(state: String(repeating: "x", count: 22)))
        let handler = make()
        handler.handle(message(), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(ended().first?["outcome"] as? String, "failed")
        XCTAssertEqual(ended().first?["code"] as? String, "STATE_MISMATCH")
        XCTAssertTrue(web.loads.isEmpty)
        XCTAssertEqual(web.clears, 1)
    }

    func testALinkThatIsNotOursIsUnverified() async throws {
        for link in [returnLink(host: "evil.example"), returnLink(path: "/auth/native/exchange"),
                     returnLink(code: "short"), URL(string: "http://passbook.mobile/auth/native/return?code=\(code)&state=\(secrets.state)")!,
                     URL(string: "https://passbook.mobile:8443/auth/native/return?code=\(code)&state=\(secrets.state)")!] {
            emitter.events.removeAll()
            auth.urls.removeAll()
            auth.immediate = .callback(link)
            let handler = make()
            handler.handle(message(), reply: emitter)
            await handler.running?.value
            XCTAssertEqual(ended().first?["code"] as? String, "LINK_UNVERIFIED", link.absoluteString)
        }
        XCTAssertTrue(web.loads.isEmpty)
    }

    // MARK: one at a time

    func testASecondSignInWhileOneRunsIsRefusedAndTheFirstContinues() async throws {
        let handler = make()
        handler.handle(message(["id": "first"]), reply: emitter)
        await settle(handler)
        handler.handle(message(["id": "second"]), reply: emitter)
        XCTAssertEqual(ended().count, 1)
        XCTAssertEqual(ended().first?["id"] as? String, "second")
        XCTAssertEqual(ended().first?["outcome"] as? String, "failed")
        XCTAssertEqual(auth.urls.count, 1)
        XCTAssertTrue(handler.inFlight)
        let first = handler.running
        auth.complete(.callback(returnLink()))
        await first?.value
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertEqual(ended().count, 1)
    }

    func testAFlowCanStartAgainAfterOneEnds() async throws {
        auth.immediate = .cancelled
        let handler = make()
        handler.handle(message(["id": "a"]), reply: emitter)
        await handler.running?.value
        handler.handle(message(["id": "b"]), reply: emitter)
        await handler.running?.value
        XCTAssertEqual(ended().compactMap { $0["id"] as? String }, ["a", "b"])
    }

    // MARK: bad requests and page changes

    func testBadRequestsAreRefusedBeforeAnythingStarts() {
        let handler = make()
        for body in [["next": "/auth/oidc/start"], ["next": "//evil.example"], ["next": "https://evil.example/"],
                     ["next": "/a/../b"], ["next": "scan"], ["stepUp": false], ["prompt": "none"]] as [[String: Any]] {
            emitter.events.removeAll()
            handler.handle(message(body), reply: emitter)
            XCTAssertEqual(ended().first?["outcome"] as? String, "failed", "\(body)")
        }
        XCTAssertFalse(handler.inFlight)
        XCTAssertTrue(web.cookies.isEmpty)
        XCTAssertFalse(auth.started)
    }

    func testBeforeHelloNothingHappens() {
        let handler = make()
        handler.handle(message(ready: false), reply: emitter)
        XCTAssertFalse(handler.inFlight)
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testANewPageEndsTheSessionQuietly() async throws {
        let handler = make()
        handler.handle(message(), reply: emitter)
        await settle(handler)
        let task = handler.running
        handler.pageStarted()
        await task?.value
        XCTAssertEqual(auth.cancels, 1)
        XCTAssertFalse(handler.inFlight)
        XCTAssertTrue(ended().isEmpty)
        XCTAssertTrue(web.loads.isEmpty)
    }

    // MARK: return link by universal link

    func testAReturnLinkWithNoFlowPendingIsIgnored() {
        let handler = make()
        handler.completeFromLink(returnLink())
        XCTAssertTrue(web.loads.isEmpty)
        XCTAssertTrue(emitter.events.isEmpty)
    }

    func testAReturnLinkFinishesAPendingFlowOnlyWithItsState() async throws {
        let handler = make()
        handler.handle(message(), reply: emitter)
        await settle(handler)
        let task = handler.running
        handler.completeFromLink(returnLink(state: String(repeating: "y", count: 22)))
        XCTAssertTrue(web.loads.isEmpty)
        XCTAssertTrue(handler.inFlight)
        handler.completeFromLink(returnLink())
        await task?.value
        XCTAssertEqual(web.loads.count, 1)
        XCTAssertFalse(handler.inFlight)
        XCTAssertTrue(ended().isEmpty)
    }

    // MARK: pieces

    func testSecretsAreTheRightShapeAndHashedLikeTheServer() {
        let generated = SignInSecrets.generate()
        XCTAssertEqual(generated.verifier.count, 43)
        XCTAssertEqual(generated.binding.count, 43)
        XCTAssertEqual(generated.challenge.count, 43)
        XCTAssertEqual(generated.bindHash.count, 43)
        XCTAssertEqual(generated.state.count, 22)
        XCTAssertNotEqual(generated, SignInSecrets.generate())
        XCTAssertEqual(SignInSecrets.digest("abc"), "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0")
        XCTAssertEqual(generated.challenge, SignInSecrets.digest(generated.verifier))
        XCTAssertEqual(generated.bindHash, SignInSecrets.digest(generated.binding))
    }

    func testOidcStartLinksMapToFlows() {
        func map(_ url: String) -> SignInRequest? { OidcStartLink.request(for: URL(string: url)) }
        XCTAssertEqual(map("https://passbook.mobile/auth/oidc/start"), SignInRequest(id: "link", next: "/scan", stepUp: false, promptLogin: false))
        XCTAssertEqual(map("https://passbook.mobile/auth/oidc/start?prompt=login&max_age=0&next=%2Fadmin"),
                       SignInRequest(id: "link", next: "/admin", stepUp: true, promptLogin: true))
        XCTAssertEqual(map("https://passbook.mobile/auth/oidc/start?next=%2Fauth%2Fx")?.next, "/scan")
        XCTAssertNil(map("https://passbook.mobile/auth/oidc/callback"))
        XCTAssertNil(map("https://evil.example/auth/oidc/start"))
        XCTAssertNil(map("https://wallet.plrs.im/auth/oidc/start"))
        XCTAssertNil(map("https://id.plrs.im/auth/oidc/start"))
    }

    func testNativePagesKeepTheirOwnStatus() {
        XCTAssertFalse(ResponsePolicy.isFailure(statusCode: 400, path: "/auth/native/exchange"))
        XCTAssertFalse(ResponsePolicy.isFailure(statusCode: 503, path: "/auth/native/start"))
        XCTAssertTrue(ResponsePolicy.isFailure(statusCode: 400, path: "/scan"))
        XCTAssertTrue(ResponsePolicy.isFailure(statusCode: 500))
    }
}
