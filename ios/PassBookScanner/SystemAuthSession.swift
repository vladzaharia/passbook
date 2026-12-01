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
            let session = ASWebAuthenticationSession(url: url, callback: .https(host: callbackHost, path: callbackPath)) { [weak self] link, error in
                let result = Self.result(link: link, error: error)
                Task { @MainActor in self?.finish(result) }
            }
            session.prefersEphemeralWebBrowserSession = true
            session.presentationContextProvider = self
            self.session = session
            if !session.start() { finish(.failed) }
        }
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

    private weak var webView: WKWebView?

    init(webView: WKWebView?) { self.webView = webView }

    /// `__Host-` rules: Secure, Path=/, host-only (no Domain attribute is ever sent for a host-only cookie).
    func setBindingCookie(_ value: String) async -> Bool {
        guard let store = webView?.configuration.websiteDataStore.httpCookieStore,
              let cookie = HTTPCookie(properties: [
                  .name: Self.cookieName, .value: value, .path: "/", .secure: "TRUE",
                  .originURL: SignInEndpoints.canonical.origin,
                  .expires: Date(timeIntervalSinceNow: 900),
              ]) else { return false }
        await store.setCookie(cookie)
        return true
    }

    func clearBindingCookie() async {
        guard let store = webView?.configuration.websiteDataStore.httpCookieStore else { return }
        for cookie in await store.allCookies() where cookie.name == Self.cookieName { await store.deleteCookie(cookie) }
    }

    func load(_ request: URLRequest) { webView?.load(request) }
}
