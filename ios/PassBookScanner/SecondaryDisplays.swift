import UIKit
import WebKit

/// One secondary screen's content slot. The app's scene delegates provide the real ones; tests provide fakes.
@MainActor
protocol DisplaySurface: AnyObject {
    /// CSS px after bar insets.
    var size: CGSize { get }
    func show(url: URL)
    /// `json` is the serialized message, relayed to the page as `PassBookCustomerDisplay.onmessage({data})`.
    func post(_ json: String)
    /// A legacy `customerStatus` or `customerBranding`: sets `PassBookCustomerDisplay.<property>` to `value` (JSON) and
    /// then delivers `message` (JSON) to `onmessage`, as on Android. A page that has not loaded yet gets the latest of
    /// each property once it has.
    func relay(property: String, value: String, message: String)
    /// The slot's page gave up (a crash loop): the slot is back to what it shows without a role.
    var onFailed: (() -> Void)? { get set }
    /// Back to what the slot shows without a role.
    func clear()
}

/// Where `SceneRoles` learns what screens exist.
@MainActor
protocol DisplaySource: AnyObject {
    var deviceKind: String { get }
    var coverSize: CGSize? { get }
    var coverOffered: Bool { get }
    var surfaces: [SecondaryRegion: DisplaySurface] { get }
    /// Called after a surface connects or disconnects, or one changes size. Any number of observers.
    func observe(_ observer: @escaping () -> Void)
}

/// The surfaces the app's secondary scenes registered. One per region; a second external display is not used.
@MainActor
final class SecondaryDisplayHosts: DisplaySource {
    static let shared = SecondaryDisplayHosts()

    private(set) var surfaces: [SecondaryRegion: DisplaySurface] = [:]
    private var observers: [() -> Void] = []
    var coverOffered: Bool {
        if #available(iOS 27.1, *) { return true }
        return false
    }
    var coverSize: CGSize? { DeviceProfile.coverSize(machine: DeviceProfile.machine) }
    var deviceKind: String {
        if UIDevice.current.userInterfaceIdiom == .pad { return "tablet" }
        return coverSize == nil ? "phone" : "foldable"
    }

    func observe(_ observer: @escaping () -> Void) { observers.append(observer) }

    /// A surface's size changed (rotation, resolution or window change on the display).
    func changed() { observers.forEach { $0() } }

    func add(_ surface: DisplaySurface, as region: SecondaryRegion) {
        guard surfaces[region] == nil else { return }
        surfaces[region] = surface
        changed()
    }

    func remove(_ surface: DisplaySurface, from region: SecondaryRegion) {
        guard surfaces[region] === surface else { return }
        surfaces[region] = nil
        changed()
    }
}

/// A scene's window as a slot: `base` shows until a role is assigned and again when it goes Off.
@MainActor
final class SceneSurface: DisplaySurface {
    private let window: UIWindow
    private let base: UIViewController
    private var generic: SecondaryDisplayViewController?
    var onFailed: (() -> Void)?

    init(window: UIWindow, base: UIViewController) {
        self.window = window
        self.base = base
    }

    var size: CGSize {
        let insets = window.safeAreaInsets
        return CGSize(width: window.bounds.width - insets.left - insets.right,
                      height: window.bounds.height - insets.top - insets.bottom)
    }

    func show(url: URL) {
        let controller = SecondaryDisplayViewController(url: url)
        controller.onFailed = { [weak self] in self?.onFailed?() }
        generic = controller
        window.rootViewController = controller
    }

    func post(_ json: String) { generic?.post(json) }

    func relay(property: String, value: String, message: String) {
        generic?.relay(property: property, value: value, message: message)
    }

    func clear() {
        generic = nil
        window.rootViewController = base
    }
}

/// A role's page on a secondary screen. It gets `PassBookCustomerDisplay` and no `PassBookNative`: no bridge op reaches the app from here.
@MainActor
final class SecondaryDisplayViewController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler {
    static let helloName = "passbookDisplayHello"
    private let url: URL
    /// The level in the current document's hello; absent is 1.
    private var hello = DisplayHelloState()
    var pageLevel: Int? { hello.level }
    private var webView: WKWebView!
    private var gate = SecondaryPageGate()
    private var reloads = ReloadBudget()
    var onFailed: (() -> Void)?

    init(url: URL) {
        self.url = url
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func loadView() {
        let userContent = WKUserContentController()
        userContent.addUserScript(WKUserScript(source: CustomerDisplayModel.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        userContent.add(WeakScriptHandler(self), name: Self.helloName)
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: ScannerDataStore.identifier)
        configuration.userContentController = userContent
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.isScrollEnabled = false
        webView.accessibilityIdentifier = "passbook-secondary-display"
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        load()
    }

    private func load() { webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30)) }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.helloName, message.frameInfo.isMainFrame, SecondaryPagePolicy.isRolePage(webView.url),
              let json = message.body as? String else { return }
        hello.hello(json)
    }

    func post(_ json: String) {
        guard gate.admitsPost, SecondaryPagePolicy.isRolePage(webView.url),
              let json = CustomerDisplayLevel.message(json, level: pageLevel),
              let data = try? JSONSerialization.data(withJSONObject: [json]),
              let argument = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.PassBookCustomerDisplay?.onmessage?.({data:\(argument)[0]})")
    }

    func relay(property: String, value: String, message: String) {
        if let update = gate.relay(.init(property: property, value: value, message: message)) { deliver(update) }
    }

    private func deliver(_ update: SecondaryPageGate.Update) {
        guard SecondaryPagePolicy.isRolePage(webView.url),
              let data = try? JSONSerialization.data(withJSONObject: [update.value, update.message, update.property]),
              let argument = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("(a=>{const d=window.PassBookCustomerDisplay;if(!d)return;d[a[2]]=JSON.parse(a[0]);d.onmessage?.({data:a[1]})})(\(argument))")
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        // The level is forgotten here and a hello is ignored until commit, so a failed navigation fails safe to level 1.
        hello.started()
        gate.started()
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { hello.didCommit() }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        gate.finished().forEach(deliver)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard SecondaryPagePolicy.allows(navigationAction.request.url, isMainFrame: navigationAction.targetFrame?.isMainFrame == true) else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        hello.started()
        gate.started()
        guard reloads.allow(at: Date()) else {
            DispatchQueue.main.async { [weak self] in self?.onFailed?() }
            return
        }
        load()
    }
}

/// The external display's scene (`UIWindowSceneSessionRoleExternalDisplayNonInteractive`): black until a role arrives.
@MainActor
final class ExternalDisplaySceneDelegate: NSObject, UIWindowSceneDelegate {
    var window: UIWindow?
    private var surface: SceneSurface?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let base = UIViewController()
        base.view.backgroundColor = .black
        let window = UIWindow(windowScene: scene)
        window.rootViewController = base
        window.makeKeyAndVisible()
        self.window = window
        let surface = SceneSurface(window: window, base: base)
        self.surface = surface
        SecondaryDisplayHosts.shared.add(surface, as: .external)
    }

    func windowScene(_ windowScene: UIWindowScene, didUpdateEffectiveGeometry previousEffectiveGeometry: UIWindowScene.Geometry) {
        SecondaryDisplayHosts.shared.changed()
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        if let surface { SecondaryDisplayHosts.shared.remove(surface, from: .external) }
        surface = nil
        window = nil
    }
}
