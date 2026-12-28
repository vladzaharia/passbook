import Foundation

/// Where the scanner's web view may go. The main frame stays on PassBook hosts; everything else opens outside
/// the app, so the scanner is always one Reload away. Subframes are limited to an explicit allowlist.
/// The bridge answers a narrower set than navigation allows: see `isBridgeOrigin`.
enum NavigationPolicy {
    enum Decision: Equatable { case allow, openExternally, cancel }

    static let trustedHost = "passbook.mobile"
    /// Redirects to the canonical host with a 308; allowed so the redirect is followed in place.
    static let redirectHost = "wallet.plrs.im"
    /// Turnstile's challenge frame on /login.
    static let frameHosts: Set<String> = ["challenges.cloudflare.com"]

    /// A PassBook page: the canonical host, its subdomains, or the redirecting host. Whole labels only.
    static func isAppHost(_ host: String) -> Bool {
        host == trustedHost || host.hasSuffix("." + trustedHost) || host == redirectHost
    }

    /// Only the canonical host on https may talk to the bridge (plus the debug origin in DEBUG builds).
    static func isBridgeOrigin(scheme: String?, host: String?, port: Int?, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Bool {
        guard let scheme = scheme?.lowercased(), let host = host?.lowercased() else { return false }
        if let debugOrigin, debugOrigin.scheme == scheme, debugOrigin.host == host, (debugOrigin.port ?? 0) == (port ?? 0) {
            return true
        }
        return scheme == "https" && host == trustedHost && [nil, 0, 443].contains(port)
    }

    /// The bridge answers the scanner at `/scan` and below, not the rest of the origin.
    static func isScanPath(_ path: String?) -> Bool {
        guard let path else { return false }
        return path == "/scan" || path.hasPrefix("/scan/")
    }

    static func isBridgeURL(_ url: URL?, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Bool {
        guard let url else { return false }
        return url.user == nil && isBridgeOrigin(scheme: url.scheme, host: url.host, port: url.port, debugOrigin: debugOrigin)
    }

    /// Op and event names any trusted-origin page may use, not only `/scan`: the admin SPA runs in the app and
    /// signs a manager in for step-up, opens settings and windows, and downloads. `hello` is here because every
    /// other op needs the handshake. Everything else (camera, tag, scan, display, capabilities) is `/scan` only.
    static let anyPageNames: Set<String> = [
        "hello", "ready", "signIn", "openSettings", "openWindow", "download", "print", "signInEnded", "shellResult"
    ]

    /// The one trust decision for every bridge gate (messages, emitter, camera, capabilities, display, sign-in).
    /// It reads the main frame's current URL (`webView.url`), never a frame's request URL, so every gate sees the
    /// same page. A `nil` name asks about the scanner page itself; an `anyPageNames` entry needs only the origin.
    static func trustsPage(_ url: URL?, name: String? = nil, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Bool {
        guard isBridgeURL(url, debugOrigin: debugOrigin) else { return false }
        if let name, ["sharedSunCapture", "sharedSunCancel", "sharedSunCancelled", "capabilities"].contains(name) {
            let path = SharedCapturePaths.raw(url)
            return SharedCapturePaths.surface(recorded: path, current: url) != nil
        }
        if let name, anyPageNames.contains(name) { return true }
        return isScanPath(url?.path)
    }

    static func isScannerPage(_ url: URL?) -> Bool { trustsPage(url) }

    /// A script message the bridge may read: main frame of a bridge-origin page. The op's own path rule is
    /// applied by the router through `trustsPage`.
    static func acceptsBridgeMessage(name: String, isMainFrame: Bool, pageURL: URL?,
                                     frameOrigin: URL? = nil, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Bool {
        guard name == "passbookNative", isMainFrame, isBridgeURL(pageURL, debugOrigin: debugOrigin) else { return false }
        // The frame's own security origin must be a bridge origin too, not only the URL the web view reports;
        // an opaque or missing origin is refused.
        guard let frameOrigin else { return false }
        return isBridgeURL(frameOrigin, debugOrigin: debugOrigin)
    }

    /// Polaris ID. Its web pages never load here and never reach Safari: sign-in is the native flow.
    static let issuerHost = "id.plrs.im"

    /// The issuer, with or without the root dot, in any case. Subdomains count.
    static func isIssuer(_ url: URL?) -> Bool {
        guard var host = url?.host?.lowercased() else { return false }
        if host.hasSuffix(".") { host.removeLast() }
        return host == issuerHost || host.hasSuffix("." + issuerHost)
    }

    /// An end-session navigation (it names `post_logout_redirect_uri`) lands on that address when it is a
    /// PassBook page, else on `scan`. Any other issuer address has no target: it is refused.
    static func logoutTarget(for issuerURL: URL, scan: URL, debugOrigin: WebOrigin? = DebugStartURL.origin) -> URL? {
        guard let items = URLComponents(url: issuerURL, resolvingAgainstBaseURL: false)?.queryItems,
              let raw = items.first(where: { $0.name == "post_logout_redirect_uri" })?.value else { return nil }
        if let target = URL(string: raw), isInApp(target, debugOrigin: debugOrigin) { return target }
        return scan
    }

    static func decide(url: URL?, isMainFrame: Bool, isTargetFrameNil: Bool = false, isLinkTap: Bool = false,
                       debugOrigin: WebOrigin? = DebugStartURL.origin) -> Decision {
        guard let url, let scheme = url.scheme?.lowercased(), !isIssuer(url) else { return .cancel }
        if isMainFrame {
            if isInApp(url, debugOrigin: debugOrigin) { return .allow }
            if scheme == "http", let host = url.host?.lowercased(), isAppHost(host) { return .cancel }
            return externallyOpenable(scheme) ? .openExternally : .cancel
        }
        if isTargetFrameNil { return externallyOpenable(scheme) && isLinkTap ? .openExternally : .cancel }
        if scheme == "about" { return .allow }
        if let debugOrigin, debugOrigin.matches(url) { return .allow }
        guard scheme == "https", let host = url.host?.lowercased() else { return .cancel }
        return host == trustedHost || frameHosts.contains(host) ? .allow : .cancel
    }

    /// A new window (`target=_blank`, `window.open`): PassBook pages load in the same web view.
    static func decideNewWindow(url: URL?, isLinkTap: Bool, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Decision {
        switch decide(url: url, isMainFrame: true, debugOrigin: debugOrigin) {
        case .allow: return .allow
        case .cancel: return .cancel
        case .openExternally: break
        }
        return decide(url: url, isMainFrame: false, isTargetFrameNil: true, isLinkTap: isLinkTap, debugOrigin: debugOrigin)
    }

    /// `http://` to a PassBook host: the same address on https.
    static func httpsUpgrade(of url: URL?) -> URL? {
        guard let url, url.scheme?.lowercased() == "http", url.user == nil, url.password == nil,
              [nil, 80].contains(url.port), let host = url.host?.lowercased(), isAppHost(host),
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        parts.scheme = "https"
        parts.port = nil
        return parts.url
    }

    /// What the web view does with one navigation, from every path that can start one: a main-frame load, a
    /// frame load and a new window. `routed` is a handler's verdict, which runs first (`BridgeRouter`).
    enum Plan: Equatable {
        case allow
        case cancel
        /// Cancelled, with the load error shown when no scanner page is up.
        case refuse
        /// Cancelled, and this loads in the web view instead.
        case load(URL)
        case openExternally(URL)
    }

    static func plan(_ info: NavigationInfo, routed: Decision?, scan: URL, debugOrigin: WebOrigin? = DebugStartURL.origin) -> Plan {
        if isIssuer(info.url), let url = info.url {
            // A subframe is dropped; only a navigation of the page itself can be a logout.
            if !info.isMainFrameTarget && !info.isTargetNil { return .cancel }
            return logoutTarget(for: url, scan: scan, debugOrigin: debugOrigin).map(Plan.load) ?? .refuse
        }
        if routed == .cancel { return .cancel }
        if routed == .allow { return .allow }
        if info.isTargetNil {
            switch decideNewWindow(url: info.url, isLinkTap: info.isLinkTap, debugOrigin: debugOrigin) {
            case .allow: return info.url.map(Plan.load) ?? .cancel
            case .cancel: return .cancel
            case .openExternally: return info.url.map(Plan.openExternally) ?? .cancel
            }
        }
        switch decide(url: info.url, isMainFrame: info.isMainFrameTarget, isTargetFrameNil: false,
                      isLinkTap: info.isLinkTap, debugOrigin: debugOrigin) {
        case .allow: return .allow
        case .cancel:
            if info.isMainFrameTarget, let secure = httpsUpgrade(of: info.url) { return .load(secure) }
            return info.isMainFrameTarget ? .refuse : .cancel
        case .openExternally: return info.url.map(Plan.openExternally) ?? .cancel
        }
    }

    private static func isInApp(_ url: URL, debugOrigin: WebOrigin?) -> Bool {
        if let debugOrigin, debugOrigin.matches(url) { return true }
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              [nil, 443].contains(url.port), let host = url.host?.lowercased() else { return false }
        return isAppHost(host)
    }

    private static func externallyOpenable(_ scheme: String) -> Bool {
        ["https", "http", "mailto", "tel", "sms"].contains(scheme)
    }
}

/// A main-frame response that is not a success is shown as a load error, not as the server's error page.
/// The native sign-in pages (`/auth/native/…`) are the exception: their refusal page is the message.
enum ResponsePolicy {
    static func isFailure(statusCode: Int, path: String? = nil) -> Bool {
        if path?.hasPrefix("/auth/native/") == true { return false }
        return !(200...299).contains(statusCode)
    }
}
