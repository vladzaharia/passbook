import Foundation

/// Where a universal link goes. Pure, so the table is testable.
enum LinkRoute: Equatable {
    /// Load this scanner URL in the web view (a `#pair=` fragment is kept).
    case scanner(URL)
    /// The handoff link of a sign-in that may be pending. Never exchanged unless one is.
    case signInReturn(URL)
    /// Not ours to show: the system browser.
    case browser(URL)
    case ignore

    /// Only the canonical host gets in-app routes (and the debug origin in DEBUG): the host the association
    /// file names. Subdomains and `wallet.plrs.im` open in the browser like any other web link.
    static func resolve(_ url: URL, debugOrigin: WebOrigin? = DebugStartURL.origin) -> LinkRoute {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return .ignore }
        guard url.user == nil, url.password == nil else { return .ignore }
        let canonical = scheme == "https" && url.host?.lowercased() == NavigationPolicy.trustedHost && [nil, 443].contains(url.port)
        guard canonical || debugOrigin?.matches(url) == true else { return .browser(url) }
        // The association file delivers `/scan` and the return path only. Sub-paths are accepted for managed
        // start URLs and the debug origin, which do not go through the system's link delivery.
        if url.path == "/scan" || url.path.hasPrefix("/scan/") { return .scanner(url) }
        if url.path == SignInEndpoints.returnPath { return .signInReturn(url) }
        return .browser(url)
    }
}

/// Universal links: `/scan…` (including `#pair=` pairing links) loads in the scanner, `/auth/native/return`
/// belongs to a pending sign-in, anything else opens in the system browser. Delivery is by the scene delegate,
/// cold (`willConnectTo`) and warm (`continue`); this handler only routes.
@MainActor
final class LinkRouter: BridgeHandler {
    let ops: Set<String> = []
    let features: [String] = []

    /// Loads a scanner URL in the web view.
    var openScanner: (URL) -> Void = { _ in }
    var openBrowser: (URL) -> Void = { _ in }
    weak var signIn: SignInHandler?

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {}

    /// A warm link: acts on the route.
    func receive(_ url: URL) {
        switch LinkRoute.resolve(url) {
        case .scanner(let target): openScanner(target)
        case .signInReturn(let link): signIn?.completeFromLink(link)
        case .browser(let target): openBrowser(target)
        case .ignore: break
        }
    }

    /// The URL a cold start loads instead of the default, or nil. A return link never loads anything: with no
    /// flow in memory there is nothing to finish.
    nonisolated static func coldStart(_ url: URL?) -> URL? {
        guard let url, case .scanner(let target) = LinkRoute.resolve(url) else { return nil }
        return target
    }
}
