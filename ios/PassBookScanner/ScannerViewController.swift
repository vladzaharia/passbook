import AVFoundation
import UIKit
import WebKit

@MainActor
final class ScannerViewController: UIViewController, WKScriptMessageHandler {
    private let hardware: ScannerHardware
    private var webView: WKWebView!
    static weak var primary: ScannerViewController?
    private let state = BridgeState()
    private let emitter: WebViewEmitter
    private let kit: BridgeKit
    private let dataStore: WKWebsiteDataStore
    private var deviceMode: DeviceModeHandler { kit.deviceMode! }
    private var lockScriptInstalled = false
    private var barsHidden = false
    private var router: BridgeRouter { kit.router }
    private var downloads: DownloadHandler? { router.handlers.lazy.compactMap { $0 as? DownloadHandler }.first }
    private var scan: ScanHandler { kit.scan }
    private var customerDisplay: CustomerDisplayHandler { kit.customerDisplay }
    private var capabilities: CapabilitiesHandler { kit.capabilities }
    private let audio = ScannerAudio()
    private nonisolated(unsafe) var activeObservers: [NSObjectProtocol] = []
    private var signInPort: WebViewSignInPort?
    private lazy var load = LoadStateController { [weak self] in self?.loadScanner() }
    private lazy var camera = CameraPermissionController(
        hardware: hardware, isPageTrusted: { [weak self] in NavigationPolicy.isScannerPage(self?.webView.url) },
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
        let dataStore = WKWebsiteDataStore(forIdentifier: ScannerDataStore.identifier)
        self.dataStore = dataStore
        // The shell's own read: the app origin, the device cookie from this web view's store, no page involved.
        let reader = URLModeReader(origin: { SignInEndpoints.active().origin },
                                   cookies: { await dataStore.httpCookieStore.allCookies() })
        let deviceMode = DeviceModeHandler(store: DeviceModeStore(), reader: reader, lock: GuidedAccessLock(),
                                           effects: DeviceModeEffects(), emitter: emitter)
        let holds = HoldFetcher(origin: { SignInEndpoints.active().origin }, cookies: { await dataStore.httpCookieStore.allCookies() })
        kit = BridgeFactory.make(hardware: hardware, state: state, context: BridgeContext(emitter: emitter), deviceMode: deviceMode, holds: holds)
        super.init(nibName: nil, bundle: nil)
        deviceMode.effects = makeEffects()
        navigation.navigationMode = { [weak self] in self?.deviceMode.profile.navigation ?? .scanOnly }
        kit.router.profile = { [weak self] in self?.deviceMode.profile ?? DeviceModeProfile.profile(for: .kiosk) }
        state.inForeground = { UIApplication.shared.applicationState != .background }
        kit.router.context.viewController = self
        kit.router.trustsPage = { [weak self] name in NavigationPolicy.trustsPage(self?.webView?.url, name: name) }
        capabilities.layout = { [weak self] in self?.layoutCapabilities() ?? [:] }
        capabilities.pageIsTrusted = { [weak self] in NavigationPolicy.trustsPage(self?.webView?.url, name: "ready") }
        capabilities.pageIsScanner = { [weak self] in NavigationPolicy.isScannerPage(self?.webView?.url) }
        capabilities.holderCanReceiveChanges = { [weak self] in
            guard let url = self?.webView?.url else { return false }
            return NavigationPolicy.trustsPage(url, name: "sharedSunCapture") && !NavigationPolicy.isScanPath(url.path)
        }
    }

    func sceneConnected(_ scene: UIScene) { router.sceneConnected(scene) }
    func sceneDisconnected(_ scene: UIScene) { router.sceneDisconnected(scene) }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func loadView() {
        let content = WKUserContentController()
        content.add(WeakScriptHandler(self), name: "passbookNative")
        content.addUserScript(Self.bridgeShim)
        downloads?.install(in: content)
        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = dataStore
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = NativeUserAgent.bundleApplicationName
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = navigation
        webView.uiDelegate = navigation
        navigation.webView = webView
        navigation.downloads = downloads
        #if DEBUG
        webView.isInspectable = true
#endif
        view = webView
        emitter.webView = webView
        router.context.webView = webView
        router.context.trackDocument(webView)
        downloads?.bind(webView: webView, context: router.context)
        downloads?.printController.isPermitted = { [weak self] in self?.deviceMode.profile.navigation != .scanOnly }
        camera.attach(to: webView)
        signInPort = WebViewSignInPort(webView: webView)
        kit.signIn.bind(port: signInPort!)
        kit.links.openBrowser = { url in UIApplication.shared.open(url) }
        Self.primary = self
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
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
        // The persisted profile is in force before the first load; the read and the lock follow it.
        kit.brightness.restoreAtLaunch()
        deviceMode.controller.applyPersisted()
        customerDisplay.registerAccessory(on: self)
        loadScanner()
        deviceMode.start()
    }

    deinit {
        for observer in activeObservers { NotificationCenter.default.removeObserver(observer) }
    }

    private func loadScanner() {
        let fallback = DebugStartURL.current.map(DebugStartURL.startURL(from:)) ?? URL(string: "https://\(NavigationPolicy.trustedHost)/scan")!
        webView.load(launch.launchRequest(fallback: fallback))
    }

    private static let bridgeShim = WKUserScript(source: """
      (() => { const bridge={onmessage:null,postMessage(message){window.webkit.messageHandlers.passbookNative.postMessage(message)}}; Object.defineProperty(window,'PassBookNative',{value:bridge,configurable:false}); })();
      """, injectionTime: .atDocumentStart, forMainFrameOnly: true)

    /// Rebuilds the page scripts for the profile: the bridge shim, plus the lock script in every frame when locked.
    private func installScripts(locked: Bool) {
        guard locked != lockScriptInstalled, let content = webView?.configuration.userContentController else { return }
        lockScriptInstalled = locked
        let loaded = webView.url != nil
        content.removeAllUserScripts()
        content.addUserScript(Self.bridgeShim)
        if locked {
            content.addUserScript(WKUserScript(source: ScanOnlyNavigation.lockScript, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        // Scripts only reach the next document: a page already up reloads so the lock script is in force.
        if locked, loaded { loadScanner() }
    }

    private func makeEffects() -> DeviceModeEffects {
        var effects = DeviceModeEffects()
        effects.apply = { [weak self] profile in
            guard let self else { return }
            scan.keepsAwake = profile.awake != .armed
            barsHidden = profile.bars == .hidden
            setNeedsStatusBarAppearanceUpdate()
            setNeedsUpdateOfHomeIndicatorAutoHidden()
            setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
            customerDisplay.setExternalDisplayAllowed(profile.secondaries == .preset)
            installScripts(locked: profile.navigation == .scanOnly)
            ScanOnlyNavigation.configure(webView: webView, locked: profile.navigation == .scanOnly)
            kit.brightness.profileApplied(profile)
            // Orientation `current` is the system's: there is no per-profile rotation to apply here.
        }
        effects.teardown = { [weak self] step in
            guard let self else { return }
            switch step {
            case .disarmScan: scan.teardown()
            case .endNfcSession:
                kit.tagMachine.reset()
                kit.sharedCapture.teardown()
            case .stopReaders: break // SEAM: iOS has no external reader session yet (reader bridge is Android only).
            case .dismissHelpAlert: break // SEAM: the help alert is a web page element on iOS.
            case .dismissAuthSheet: kit.signIn.applyTeardown(step)
            case .closeSecondaryWebViews: customerDisplay.setStatus(.ready)
            case .dropKeepAwake: scan.keepsAwake = false
            case .restoreBrightness: kit.brightness.restore()
            }
        }
        effects.wipe = { [weak self] step in
            guard let self else { return }
            switch step {
            case .cookie:
                let store = dataStore.httpCookieStore
                for cookie in await store.allCookies() { await store.deleteCookie(cookie) }
            case .websiteData, .offlineQueue, .cachedRosters:
                // The queue and the rosters live in web storage, which this removes with everything else.
                await dataStore.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
            case .pushToken: break // SEAM: this build registers no push token.
            }
        }
        effects.returnToScan = { [weak self] in self?.loadScanner() }
        effects.unloadPage = { [weak self] in await self?.navigation.blank() }
        return effects
    }

    override var prefersStatusBarHidden: Bool { barsHidden }
    override var prefersHomeIndicatorAutoHidden: Bool { barsHidden }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { barsHidden ? .all : [] }

    /// A link that opened the app (see `LaunchRouter`).
    func coldLink(_ url: URL) { launch.coldLink(url) }

    func receiveLink(_ url: URL) { launch.receiveLink(url) }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        kit.brightness.screenMayHaveChanged()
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

    func refreshCapabilities() {
        capabilities.refresh()
        kit.displays.refresh()
    }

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
        let origin = message.frameInfo.securityOrigin
        var parts = URLComponents()
        parts.scheme = origin.protocol
        parts.host = origin.host
        parts.port = origin.port == 0 ? nil : origin.port
        guard NavigationPolicy.acceptsBridgeMessage(
                name: message.name, isMainFrame: message.frameInfo.isMainFrame, pageURL: webView.url, frameOrigin: parts.url),
              let raw = message.body as? String, raw.utf8.count <= SceneRoles.inboundLimit else { return }
        router.receive(raw: raw)
    }
}
