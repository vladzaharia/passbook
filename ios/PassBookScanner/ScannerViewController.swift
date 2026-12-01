import AVFoundation
import Network
import UIKit
import WebKit

@MainActor
final class ScannerViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let hardware: ScannerHardware
    private var webView: WKWebView!
    private var trustedOrigin: String { "https://\(trustedHost)" }
    private var trustedHost: String { NavigationPolicy.trustedHost }
    static weak var primary: ScannerViewController?
    private var crashPolicy = CrashPolicy()
    private let state = BridgeState()
    private let emitter: WebViewEmitter
    private let kit: BridgeKit
    private var router: BridgeRouter { kit.router }
    private var scan: ScanHandler { kit.scan }
    private var customerDisplay: CustomerDisplayHandler { kit.customerDisplay }
    private var capabilities: CapabilitiesHandler { kit.capabilities }
    private var loadErrorView: UIView?
    private var launchCover: UIView?
    private var coverTimeout: Task<Void, Never>?
    private let audio = ScannerAudio()
    private nonisolated(unsafe) var pathMonitor: NWPathMonitor?
    private nonisolated(unsafe) var activeObservers: [NSObjectProtocol] = []
    private var wasOnline: Bool?
    private var autoReloaded = false
    private var cameraCard: UIView?
    private var cameraCardDismissedFor: AVAuthorizationStatus?
    private var lastCameraStatus = AVCaptureDevice.authorizationStatus(for: .video)
    private var signInPort: WebViewSignInPort?
    /// A universal link that opened the app: the first load goes there instead of the start URL.
    private var launchLink: URL?
    private var pairPendingMark = false

    init() {
        let hardware = ScannerHardware()
        self.hardware = hardware
        let emitter = WebViewEmitter(state: state)
        self.emitter = emitter
        kit = BridgeFactory.make(hardware: hardware, state: state, context: BridgeContext(emitter: emitter))
        super.init(nibName: nil, bundle: nil)
        state.inForeground = { UIApplication.shared.applicationState != .background }
        kit.router.context.viewController = self
        capabilities.layout = { [weak self] in self?.layoutCapabilities() ?? [:] }
        capabilities.pageIsTrusted = { [weak self] in
            NavigationPolicy.isBridgeURL(self?.webView?.url)
        }
    }

    func sceneConnected(_ scene: UIScene) { router.sceneConnected(scene) }
    func sceneDisconnected(_ scene: UIScene) { router.sceneDisconnected(scene) }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func loadView() {
        let content = WKUserContentController()
        content.add(WeakScriptHandler(self), name: "passbookNative")
        content.addUserScript(WKUserScript(source: """
          (() => { const bridge={onmessage:null,postMessage(message){window.webkit.messageHandlers.passbookNative.postMessage(message)}}; Object.defineProperty(window,'PassBookNative',{value:bridge,configurable:false}); })();
          """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = NativeUserAgent.bundleApplicationName
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        #if DEBUG
        webView.isInspectable = true
#endif
        view = webView
        emitter.webView = webView
        router.context.webView = webView
        signInPort = WebViewSignInPort(webView: webView)
        kit.signIn.bind(port: signInPort!)
        kit.links.openScanner = { [weak self] url in self?.openLink(url) }
        kit.links.openBrowser = { url in UIApplication.shared.open(url) }
        Self.primary = self
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        customerDisplay.registerAccessory(on: self)
        launchCover = LaunchCover.install(in: view)
        coverTimeout = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(LaunchCover.timeoutSeconds))
            guard !Task.isCancelled, self?.launchCover != nil else { return }
            Log.bridge.error("load.timeout")
            self?.showLoadError()
        }
        kit.ready.onReady = { [weak self] in self?.removeLaunchCover() }
        audio.activate()
        let center = NotificationCenter.default
        let audioReactivate: (Notification) -> Void = { [weak self] note in
            guard AudioEvent(note)?.shouldReactivate == true else { return }
            Task { @MainActor in self?.audio.activate() }
        }
        activeObservers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main, using: audioReactivate),
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main, using: audioReactivate),
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    self?.router.didBecomeActive()
                    self?.audio.activate()
                    self?.recheckCamera()
                }
            },
            center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.router.willResignActive() }
            },
            center.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.applyManagedPair() }
            },
        ]
        loadScanner()
    }

    deinit {
        pathMonitor?.cancel()
        for observer in activeObservers { NotificationCenter.default.removeObserver(observer) }
    }

    /// Access granted in Settings: drop the card and reload. A changed status re-arms a dismissed card.
    private func recheckCamera() {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        if cameraCardDismissedFor != status { cameraCardDismissedFor = nil }
        let reload = CameraRecheck.shouldReload(previous: lastCameraStatus, current: status)
        lastCameraStatus = status
        guard reload else { return }
        hideCameraCard()
        loadScanner()
    }

    private func hideCameraCard() {
        cameraCard?.removeFromSuperview()
        cameraCard = nil
    }

    private func showCameraCard() {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        guard cameraCard == nil, cameraCardDismissedFor != status else { return }
        cameraCard = CameraCard.install(in: view) { [weak self] in
            self?.cameraCardDismissedFor = AVCaptureDevice.authorizationStatus(for: .video)
            self?.hideCameraCard()
        }
    }

    private func removeLaunchCover() {
        guard let cover = launchCover else { return }
        launchCover = nil
        coverTimeout?.cancel()
        coverTimeout = nil
        LaunchCover.remove(cover)
    }

    private func loadScanner() {
        let fallback = DebugStartURL.current.map(DebugStartURL.startURL(from:)) ?? URL(string: "\(trustedOrigin)/scan")!
        let launch = ManagedConfig.launchURL(link: launchLink, config: .current(), fallback: fallback)
        launchLink = nil
        pairPendingMark = pairPendingMark || launch.appliedPair
        webView.load(URLRequest(url: launch.url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
    }

    /// A link that opened the app. A scanner link replaces the first load; anything else is routed like a warm link.
    func coldLink(_ url: URL) {
        if let target = LinkRouter.coldStart(url) { launchLink = target } else { kit.links.receive(url) }
    }

    func receiveLink(_ url: URL) { kit.links.receive(url) }

    /// The page reads `#pair=` once at boot, so a link that differs from the current page only by its fragment
    /// needs a reload, which a fragment navigation would not do.
    private func openLink(_ url: URL) {
        removeLaunchCover()
        if let current = webView.url, NavigationPolicy.isBridgeURL(current), Self.sameDocument(current, url),
           let hash = url.fragment, let data = try? JSONSerialization.data(withJSONObject: [hash]),
           let list = String(data: data, encoding: .utf8) {
            webView.evaluateJavaScript("location.hash = \(list)[0]; location.reload()")
        } else {
            webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
        }
    }

    private static func sameDocument(_ a: URL, _ b: URL) -> Bool {
        var left = URLComponents(url: a, resolvingAgainstBaseURL: false)
        var right = URLComponents(url: b, resolvingAgainstBaseURL: false)
        left?.fragment = nil
        right?.fragment = nil
        return left == right
    }

    /// A managed pairing link that arrives while the app runs loads once.
    private func applyManagedPair() {
        let config = ManagedConfig.current()
        guard !pairPendingMark, let pair = config.unappliedPair() else { return }
        config.markPairApplied()
        openLink(pair)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        refreshCapabilities()
    }

    @available(iOS 26.0, *)
    override func updateProperties() {
        super.updateProperties()
        refreshCapabilities()
    }

    func pause() { scan.pause() }

    /// Ends a scene's scanner: nothing keeps running for a window that is gone.
    func teardown() {
        router.teardown()
        audio.deactivate()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "passbookNative")
        webView.stopLoading()
        if Self.primary === self { Self.primary = nil }
    }

    func refreshCapabilities() { capabilities.refresh() }

    func pump() { scan.pump() }

    private func layoutCapabilities() -> [String: Any] {
        var posture = "unknown"
        var division: Any = NSNull()
        if #available(iOS 27.1, *),
           let region = webView.reservedRegions(kind: .division, options: .includeInactive).first {
            posture = region.isActive ? "half-folded" : "unfolded"
            division = [
                "x": max(0, region.frame.minX),
                "y": max(0, region.frame.minY),
                "width": max(0, region.frame.width),
                "height": max(0, region.frame.height)
            ]
        }
        return ["posture": posture, "division": division]
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "passbookNative", message.frameInfo.isMainFrame,
              NavigationPolicy.isBridgeOrigin(scheme: message.frameInfo.securityOrigin.protocol,
                                              host: message.frameInfo.securityOrigin.host,
                                              port: message.frameInfo.securityOrigin.port),
              let raw = message.body as? String, raw.utf8.count <= 8192 else { return }
        router.receive(raw: raw)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let isMainFrame = navigationAction.targetFrame?.isMainFrame == true
        let decision = (isMainFrame ? router.decideNavigation(navigationAction) : nil) ?? NavigationPolicy.decide(
            url: url,
            isMainFrame: isMainFrame,
            isTargetFrameNil: navigationAction.targetFrame == nil,
            isLinkTap: navigationAction.navigationType == .linkActivated)
        if navigationAction.targetFrame == nil,
           NavigationPolicy.decideNewWindow(url: url, isLinkTap: navigationAction.navigationType == .linkActivated) == .allow {
            decisionHandler(.cancel)
            webView.load(navigationAction.request)
            return
        }
        switch decision {
        case .allow:
            decisionHandler(.allow)
        case .cancel:
            Log.bridge.info("nav.blocked")
            decisionHandler(.cancel)
            if isMainFrame, let secure = NavigationPolicy.httpsUpgrade(of: url) {
                webView.load(URLRequest(url: secure))
            } else if isMainFrame, launchCover != nil {
                showLoadError()
            }
        case .openExternally:
            decisionHandler(.cancel)
            if let url { UIApplication.shared.open(url) }
            // The scanner page stays up. If there is none (a redirect on first load), offer Reload.
            if !NavigationPolicy.isBridgeURL(webView.url) { showLoadError() }
        }
    }

    /// Cancelled and policy-interrupted loads are not failures.
    private func isBenign(_ error: Error) -> Bool {
        let nsError = error as NSError
        return (nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled)
            || (nsError.domain == "WebKitErrorDomain" && nsError.code == 102)
    }

    private func resetBridge() { router.pageStarted() }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        resetBridge()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Log.bridge.error("web.terminated")
        router.webContentTerminated()
        switch crashPolicy.record(now: ProcessInfo.processInfo.systemUptime) {
        case .reload: loadScanner()
        case .askOperator: showLoadError(message: "The scanner stopped. Reload to continue.")
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        guard navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse,
              ResponsePolicy.isFailure(statusCode: http.statusCode, path: http.url?.path) else { decisionHandler(.allow); return }
        Log.bridge.error("load.status")
        decisionHandler(.cancel)
        removeLaunchCover()
        showLoadError()
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let url = navigationAction.request.url
        switch NavigationPolicy.decideNewWindow(url: url, isLinkTap: navigationAction.navigationType == .linkActivated) {
        case .allow: webView.load(navigationAction.request)
        case .openExternally: if let url { UIApplication.shared.open(url) }
        case .cancel: Log.bridge.info("nav.blocked")
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if pairPendingMark {
            pairPendingMark = false
            ManagedConfig.current().markPairApplied()
        }
        removeLaunchCover()
        loadErrorView?.removeFromSuperview()
        loadErrorView = nil
        pathMonitor?.cancel()
        pathMonitor = nil
        router.pageLoaded()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard !isBenign(error) else { return }
        removeLaunchCover()
        Log.bridge.error("load.failed")
        router.pageFailed(error)
        showLoadError()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard !isBenign(error) else { return }
        removeLaunchCover()
        Log.bridge.error("load.failed")
        router.pageFailed(error)
        showLoadError()
    }

    /// Reloads once when connectivity comes back while the overlay is up; the Reload button stays.
    private func retryWhenOnline() {
        pathMonitor?.cancel()
        let monitor = NWPathMonitor()
        wasOnline = nil
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor in
                guard let self else { return }
                let reload = ReloadOnReconnect.shouldReload(wasOnline: self.wasOnline, online: online,
                                                            overlayShowing: self.loadErrorView != nil, alreadyReloaded: self.autoReloaded)
                self.wasOnline = online
                guard reload else { return }
                self.autoReloaded = true
                self.loadScanner()
            }
        }
        monitor.start(queue: .main)
        pathMonitor = monitor
    }
    private func showLoadError(message: String = "Could not load the scanner. Check your connection.") {
        removeLaunchCover()
        guard loadErrorView == nil else { return }
        autoReloaded = false
        loadErrorView = LoadErrorOverlay.install(in: view, message: message) { [weak self] in
            self?.crashPolicy.reset()
            self?.loadScanner()
        }
        retryWhenOnline()
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        guard type == .camera, NavigationPolicy.isBridgeOrigin(scheme: origin.protocol, host: origin.host, port: origin.port), frame.isMainFrame,
              UIApplication.shared.applicationState != .background else { decisionHandler(.deny); return }
        // The system alert leaves the app inactive while the grant arrives, so only a background app is refused.
        hardware.requestCameraPermission { [weak self] granted in
            guard let self, UIApplication.shared.applicationState != .background,
                  NavigationPolicy.isBridgeURL(self.webView.url) else {
                decisionHandler(.deny); return
            }
            decisionHandler(granted ? .grant : .deny)
            self.lastCameraStatus = AVCaptureDevice.authorizationStatus(for: .video)
            if !granted, AVCaptureDevice.authorizationStatus(for: .video) != .notDetermined {
                self.showCameraCard()
            }
        }
    }
}
