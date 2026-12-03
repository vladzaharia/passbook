import AVFoundation
import UIKit
import WebKit

/// The scanner's and the customer display's web data: its own store, kept out of iCloud and device backups.
enum ScannerDataStore {
    static let identifier = UUID(uuidString: "5C4A9E3B-7D21-4F6A-9B58-2E0D1A7C3F64")!

    static func excludeFromBackup() {
        guard var dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first?
            .appendingPathComponent("WebKit", isDirectory: true) else { return }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try dir.setResourceValues(values)
        } catch { Log.bridge.error("webdata.backupExclude") }
    }
}

@MainActor
final class ScannerViewController: UIViewController, WKScriptMessageHandler {
    private let hardware: ScannerHardware
    private var webView: WKWebView!
    static weak var primary: ScannerViewController?
    private let state = BridgeState()
    private let emitter: WebViewEmitter
    private let kit: BridgeKit
    private var router: BridgeRouter { kit.router }
    private var scan: ScanHandler { kit.scan }
    private var customerDisplay: CustomerDisplayHandler { kit.customerDisplay }
    private var capabilities: CapabilitiesHandler { kit.capabilities }
    private let audio = ScannerAudio()
    private nonisolated(unsafe) var activeObservers: [NSObjectProtocol] = []
    private var signInPort: WebViewSignInPort?
    private lazy var load = LoadStateController { [weak self] in self?.loadScanner() }
    private lazy var camera = CameraPermissionController(
        hardware: hardware, isPageTrusted: { [weak self] in NavigationPolicy.isBridgeURL(self?.webView.url) },
        reload: { [weak self] in self?.loadScanner() })
    private lazy var launch = LaunchRouter(
        links: kit.links, currentURL: { [weak self] in self?.webView.url },
        load: { [weak self] in self?.webView.load($0) }, evaluate: { [weak self] in self?.webView.evaluateJavaScript($0) },
        removeCover: { [weak self] in self?.load.removeCover() })
    private lazy var navigation = ScannerNavigationDelegate(
        router: kit.router, load: load, camera: camera,
        scanURL: { SignInEndpoints.active().origin.appendingPathComponent("scan") },
        pageFinished: { [weak self] in self?.launch.pageFinished() })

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
        ScannerDataStore.excludeFromBackup()
        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = WKWebsiteDataStore(forIdentifier: ScannerDataStore.identifier)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = NativeUserAgent.bundleApplicationName
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = navigation
        webView.uiDelegate = navigation
        navigation.webView = webView
        #if DEBUG
        webView.isInspectable = true
#endif
        view = webView
        emitter.webView = webView
        router.context.webView = webView
        camera.attach(to: webView)
        signInPort = WebViewSignInPort(webView: webView)
        kit.signIn.bind(port: signInPort!)
        kit.links.openBrowser = { url in UIApplication.shared.open(url) }
        Self.primary = self
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        customerDisplay.registerAccessory(on: self)
        load.installCover(in: view)
        kit.ready.onReady = { [weak self] in self?.load.removeCover() }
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
                    self?.camera.recheck()
                }
            },
            center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.router.willResignActive() }
            },
            center.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.launch.applyManagedPair() }
            },
        ]
        loadScanner()
    }

    deinit {
        for observer in activeObservers { NotificationCenter.default.removeObserver(observer) }
    }

    private func loadScanner() {
        let fallback = DebugStartURL.current.map(DebugStartURL.startURL(from:)) ?? URL(string: "https://\(NavigationPolicy.trustedHost)/scan")!
        webView.load(launch.launchRequest(fallback: fallback))
    }

    /// A link that opened the app (see `LaunchRouter`).
    func coldLink(_ url: URL) { launch.coldLink(url) }

    func receiveLink(_ url: URL) { launch.receiveLink(url) }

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
              NavigationPolicy.isScanPath(message.frameInfo.request.url?.path),
              let raw = message.body as? String, raw.utf8.count <= 8192 else { return }
        router.receive(raw: raw)
    }
}
