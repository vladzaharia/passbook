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
    private let router: BridgeRouter
    private let scan: ScanHandler
    private let customerDisplay: CustomerDisplayHandler
    private let capabilities: CapabilitiesHandler
    private var loadErrorView: UIView?
    private nonisolated(unsafe) var pathMonitor: NWPathMonitor?
    private nonisolated(unsafe) var activeObservers: [NSObjectProtocol] = []
    private var wasOnline: Bool?
    private var autoReloaded = false
    private var cameraCard: UIView?
    private var cameraCardDismissedFor: AVAuthorizationStatus?
    private var lastCameraStatus = AVCaptureDevice.authorizationStatus(for: .video)

    init() {
        let hardware = ScannerHardware()
        self.hardware = hardware
        emitter = WebViewEmitter(state: state)
        router = BridgeRouter(state: state, emitter: emitter)
        scan = ScanHandler(hardware: hardware, state: state, emitter: emitter)
        let scan = scan
        customerDisplay = CustomerDisplayHandler(isArmed: { scan.armed })
        capabilities = CapabilitiesHandler(hardware: hardware, state: state, emitter: emitter)
        super.init(nibName: nil, bundle: nil)
        capabilities.layout = { [weak self] in self?.layoutCapabilities() ?? [:] }
        capabilities.pageIsTrusted = { [weak self] in
            self?.webView?.url?.host == NavigationPolicy.trustedHost && self?.webView?.url?.scheme == "https"
        }
        state.inForeground = { UIApplication.shared.applicationState != .background }
        scan.onPause = { [weak self] in self?.customerDisplay.setStatus(.ready) }
        capabilities.router = router
        router.register(scan)
        router.register(TagReadHandler(hardware: hardware, scan: scan))
        router.register(HapticHandler())
        router.register(customerDisplay)
        router.registerPlaceholders()
        router.register(capabilities)
    }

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
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        #if DEBUG
        webView.isInspectable = true
#endif
        view = webView
        emitter.webView = webView
        Self.primary = self
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        customerDisplay.registerAccessory(on: self)
        let center = NotificationCenter.default
        activeObservers = [
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    self?.router.didBecomeActive()
                    self?.recheckCamera()
                }
            },
            center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.router.willResignActive() }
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

    private func loadScanner() {
        let url = URL(string: "\(trustedOrigin)/scan")!
        webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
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
              message.frameInfo.securityOrigin.host == trustedHost,
              message.frameInfo.securityOrigin.protocol == "https",
              let raw = message.body as? String, raw.utf8.count <= 8192 else { return }
        router.receive(raw: raw)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let decision = NavigationPolicy.decide(
            url: url,
            isMainFrame: navigationAction.targetFrame?.isMainFrame == true,
            isTargetFrameNil: navigationAction.targetFrame == nil,
            isLinkTap: navigationAction.navigationType == .linkActivated)
        switch decision {
        case .allow:
            decisionHandler(.allow)
        case .cancel:
            Log.bridge.info("nav.blocked")
            decisionHandler(.cancel)
        case .openExternally:
            decisionHandler(.cancel)
            if let url { UIApplication.shared.open(url) }
            // The scanner page stays up. If there is none (a redirect on first load), offer Reload.
            if webView.url?.host != trustedHost { showLoadError() }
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
        resetBridge()
        switch crashPolicy.record(now: ProcessInfo.processInfo.systemUptime) {
        case .reload: loadScanner()
        case .askOperator: showLoadError(message: "The scanner stopped. Reload to continue.")
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loadErrorView?.removeFromSuperview()
        loadErrorView = nil
        pathMonitor?.cancel()
        pathMonitor = nil
        router.pageLoaded()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard !isBenign(error) else { return }
        Log.bridge.error("load.failed")
        showLoadError()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard !isBenign(error) else { return }
        Log.bridge.error("load.failed")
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
        guard loadErrorView == nil else { return }
        autoReloaded = false
        loadErrorView = LoadErrorOverlay.install(in: view, message: message) { [weak self] in
            self?.crashPolicy.reset()
            self?.loadScanner()
        }
        retryWhenOnline()
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        guard type == .camera, origin.host == trustedHost, origin.protocol == "https", frame.isMainFrame,
              UIApplication.shared.applicationState != .background else { decisionHandler(.deny); return }
        // The system alert leaves the app inactive while the grant arrives, so only a background app is refused.
        hardware.requestCameraPermission { [weak self] granted in
            guard let self, UIApplication.shared.applicationState != .background,
                  self.webView.url?.host == self.trustedHost, self.webView.url?.scheme == "https" else {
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
