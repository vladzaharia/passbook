import AuthenticationServices
import UIKit
import WebKit

/// `ASWebAuthenticationSession` with the https callback form (iOS 17.4): the session ends when the browser
/// reaches the verified universal link `https://<host><path>`. Ephemeral, so Polaris ID asks for a fresh login
/// and no cookie stays in Safari or in this app.
@MainActor
final class SystemAuthSession: NSObject, AuthSessionRunning, ASWebAuthenticationPresentationContextProviding {
    private let window: () -> UIWindow?
    private var session: ASWebAuthenticationSession?
    private var continuation: CheckedContinuation<AuthSessionResult, Never>?

    init(window: @escaping () -> UIWindow?) { self.window = window }

    func run(url: URL, callbackHost: String, callbackPath: String) async -> AuthSessionResult {
        guard continuation == nil, window() != nil else { return .unavailable }
        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            let session = Self.makeSession(url: url, callbackHost: callbackHost, callbackPath: callbackPath) { [weak self] link, error in
                let result = Self.result(link: link, error: error)
                Task { @MainActor in self?.finish(result) }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() { finish(.failed) }
        }
    }

    /// Always ephemeral: no cookie from the login stays in Safari or in this app.
    static func makeSession(url: URL, callbackHost: String, callbackPath: String,
                            completion: @escaping ASWebAuthenticationSession.CompletionHandler) -> ASWebAuthenticationSession {
        let session = ASWebAuthenticationSession(url: url, callback: .https(host: callbackHost, path: callbackPath), completionHandler: completion)
        session.prefersEphemeralWebBrowserSession = true
        return session
    }

    func cancel() { session?.cancel() }

    private func finish(_ result: AuthSessionResult) {
        let pending = continuation
        continuation = nil
        session = nil
        pending?.resume(returning: result)
    }

    nonisolated static func result(link: URL?, error: Error?) -> AuthSessionResult {
        if let link { return .callback(link) }
        if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin { return .cancelled }
        return .failed
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window() ?? ASPresentationAnchor()
    }
}

/// The scanner's web view as the sign-in port: the binding cookie goes into its cookie store, the exchange
/// request loads in it.
@MainActor
final class WebViewSignInPort: SignInWebPort {
    static let cookieName = "__Host-wallet_native"
    /// The server's pending flow lives 10 minutes and the exchange follows the sign-in at once; the cookie
    /// only has to outlive the sheet.
    static let lifetime: TimeInterval = 300

    private weak var webView: WKWebView?
    private let endpoints: SignInEndpoints
    private let now: () -> Date

    init(webView: WKWebView?, endpoints: SignInEndpoints = .active(), now: @escaping () -> Date = Date.init) {
        self.webView = webView
        self.endpoints = endpoints
        self.now = now
    }

    /// The same attributes the server gives its own cookies (`cookies.ts`): Secure, HttpOnly, SameSite=Lax,
    /// Path=/. `__Host-` also needs host-only: `originURL` without a `domain` gives a cookie for the host alone.
    static func bindingCookie(_ value: String, endpoints: SignInEndpoints, now: Date) -> HTTPCookie? {
        HTTPCookie(properties: [
            .name: cookieName, .value: value, .path: "/", .originURL: endpoints.origin, .secure: "TRUE",
            HTTPCookiePropertyKey("HttpOnly"): "TRUE",
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteLax,
            .expires: now.addingTimeInterval(lifetime),
        ])
    }

    func setBindingCookie(_ value: String) async -> Bool {
        guard let store = webView?.configuration.websiteDataStore.httpCookieStore,
              let cookie = Self.bindingCookie(value, endpoints: endpoints, now: now()) else { return false }
        await store.setCookie(cookie)
        return true
    }

    func clearBindingCookie() async {
        guard let store = webView?.configuration.websiteDataStore.httpCookieStore else { return }
        for cookie in await store.allCookies() where cookie.name == Self.cookieName { await store.deleteCookie(cookie) }
    }

    func load(_ request: URLRequest) { webView?.load(request) }
}
