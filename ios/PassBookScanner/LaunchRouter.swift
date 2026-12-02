import Foundation

/// Where the scanner loads: the first load of a launch and every link that arrives later. Cold links
/// (`willConnectTo`) and warm links (`continue`) both end here; the web view is reached through closures.
@MainActor
final class LaunchRouter {
    private let links: LinkRouter
    private let defaults: UserDefaults
    private let currentURL: () -> URL?
    private let load: (URLRequest) -> Void
    private let evaluate: (String) -> Void
    private let removeCover: () -> Void
    /// A universal link that opened the app: the first load goes there instead of the start URL.
    private(set) var launchLink: URL?
    private(set) var pairPendingMark = false

    init(links: LinkRouter, defaults: UserDefaults = .standard, currentURL: @escaping () -> URL?,
         load: @escaping (URLRequest) -> Void, evaluate: @escaping (String) -> Void, removeCover: @escaping () -> Void) {
        self.links = links
        self.defaults = defaults
        self.currentURL = currentURL
        self.load = load
        self.evaluate = evaluate
        self.removeCover = removeCover
        links.openScanner = { [weak self] url in self?.openLink(url) }
    }

    /// A link that opened the app. A scanner link replaces the first load; anything else is routed like a warm link.
    func coldLink(_ url: URL) {
        if let target = LinkRouter.coldStart(url) { launchLink = target } else { links.receive(url) }
    }

    /// A link that arrives while the app runs. One that loads a page mid-flow ends the pending sign-in, like any
    /// navigation does (`SignInHandler.pageStarted`); a return link instead finishes that sign-in.
    func receiveLink(_ url: URL) { links.receive(url) }

    /// The first load: a link, a new managed pairing link, the managed start URL, then `fallback`.
    func launchRequest(fallback: URL) -> URLRequest {
        let launch = ManagedConfig.launchURL(link: launchLink, config: .current(defaults), defaults: defaults, fallback: fallback)
        launchLink = nil
        pairPendingMark = pairPendingMark || launch.appliedPair
        return URLRequest(url: launch.url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30)
    }

    /// The page the launch load opened is up: a pairing link counts as applied.
    func pageFinished() {
        guard pairPendingMark else { return }
        pairPendingMark = false
        ManagedConfig.current(defaults).markPairApplied(defaults)
    }

    /// A managed pairing link that arrives while the app runs loads once. Any change to the app's defaults runs
    /// this; the stored fingerprint keeps an applied link from loading again.
    func applyManagedPair() {
        let config = ManagedConfig.current(defaults)
        guard !pairPendingMark, let pair = config.unappliedPair(defaults) else { return }
        config.markPairApplied(defaults)
        openLink(pair)
    }

    /// The page reads `#pair=` once at boot, so a link that differs from the current page only by its fragment
    /// needs a reload, which a fragment navigation would not do. The page shows `previewPair` and asks for
    /// confirmation before it pairs (`scan-app.tsx`); a link never pairs on its own, and this relies on that.
    func openLink(_ url: URL) {
        removeCover()
        if let current = currentURL(), NavigationPolicy.isBridgeURL(current), Self.sameDocument(current, url),
           let hash = url.fragment, let data = try? JSONSerialization.data(withJSONObject: [hash]),
           let list = String(data: data, encoding: .utf8) {
            evaluate("location.hash = \(list)[0]; location.reload()")
        } else {
            load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
        }
    }

    static func sameDocument(_ a: URL, _ b: URL) -> Bool {
        var left = URLComponents(url: a, resolvingAgainstBaseURL: false)
        var right = URLComponents(url: b, resolvingAgainstBaseURL: false)
        left?.fragment = nil
        right?.fragment = nil
        return left == right
    }
}
