import UIKit
import WebKit

enum CustomerScanStatus: String {
    case ready
    case checking
    case accepted
    case checkedOut
    case rejected
    case failed

    var title: String {
        switch self {
        case .ready: "Hold up your pass"
        case .checking: "Checking pass"
        case .accepted: "Checked in"
        case .checkedOut: "Checked out"
        case .rejected: "Please see the desk"
        case .failed: "Please see the desk"
        }
    }

    var symbol: String {
        switch self {
        case .ready: "wave.3.right.circle"
        case .checking: "hourglass.circle"
        case .checkedOut: "checkmark.circle.fill"
        case .accepted: "checkmark.circle.fill"
        case .rejected: "xmark.circle.fill"
        case .failed: "exclamationmark.circle.fill"
        }
    }

    var color: UIColor {
        switch self {
        case .ready, .checking: .secondaryLabel
        case .accepted, .checkedOut: .systemGreen
        case .rejected: .systemRed
        case .failed: .systemOrange
        }
    }
}

struct CustomerDisplayBranding: Equatable {
    let name: String
    let accent: String?
    let logoSha: String?

    init(name: String, accent: String?, logoSha: String?) {
        self.name = name
        self.accent = accent
        self.logoSha = logoSha
    }

    init?(payload: [String: Any]) {
        guard Set(payload.keys) == Set(["name", "accent", "logoSha"]),
              let rawName = payload["name"] as? String else { return nil }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.utf8.count <= 120 else { return nil }

        let accentValue = payload["accent"]
        let logoValue = payload["logoSha"]
        guard accentValue is NSNull || accentValue is String,
              logoValue is NSNull || logoValue is String else { return nil }
        let accent = accentValue as? String
        let logoSha = logoValue as? String
        if let accent, accent.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) == nil {
            return nil
        }
        if let logoSha, logoSha.range(of: "^[0-9a-f]{64}$", options: .regularExpression) == nil {
            return nil
        }
        self.name = name
        self.accent = accent
        self.logoSha = logoSha
    }

    var payload: [String: Any] {
        var value: [String: Any] = ["name": name, "accent": NSNull(), "logoSha": NSNull()]
        if let accent { value["accent"] = accent }
        if let logoSha { value["logoSha"] = logoSha }
        return value
    }
}

@MainActor
final class CustomerDisplayModel: NSObject {
    /// `revision` marks a new verdict; the web replays its cue and animation on a change, so only `status` bumps it.
    var revision = 0
    var branding = CustomerDisplayBranding(name: "PassBook", accent: nil, logoSha: nil) {
        didSet { notify(.branding) }
    }
    var sound = false {
        didSet { notify(.sound) }
    }
    /// Set before `branding`, whose change carries it to the role pages. Nil falls the page back to its default.
    var timeZone: String?
    var status: CustomerScanStatus = .ready {
        didSet {
            revision += 1
            notify(.status)
        }
    }
    var onChange: (() -> Void)?

    enum Change { case status, branding, sound }
    /// Observers besides the camera-accessory view: the role pages on secondary displays.
    private var observers: [(Change) -> Void] = []

    func observe(_ observer: @escaping (Change) -> Void) { observers.append(observer) }

    private func notify(_ change: Change) {
        onChange?()
        observers.forEach { $0(change) }
    }

    /// Always a Bool: an absent `sound` would leave the web display on its last value.
    static func soundFlag(in request: [String: Any]) -> Bool { request["sound"] as? Bool ?? false }

    /// Syntactic check only (the display page validates with Intl): an invalid or absent zone is nil, never an error.
    static func timeZone(in request: [String: Any]) -> String? {
        guard let zone = request["timeZone"] as? String, zone.utf8.count <= 64,
              zone.range(of: "^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$", options: .regularExpression) != nil else { return nil }
        return zone
    }

    var bridgePayload: [String: Any] {
        var value: [String: Any] = ["status": status.rawValue, "revision": revision, "branding": branding.payload, "sound": sound]
        if let timeZone { value["timeZone"] = timeZone }
        return value
    }

    static let bridgeScript = """
      (() => {
        const bridge = {
          status: 'ready',
          revision: 0,
          branding: {name: 'PassBook', accent: null, logoSha: null},
          sound: false,
          timeZone: null,
          onmessage: null,
          hello(value) {
            try { window.webkit?.messageHandlers?.passbookDisplayHello?.postMessage(JSON.stringify(value)); } catch (e) {}
          },
          update(value) {
            this.status = value.status;
            this.revision = value.revision;
            this.branding = value.branding ?? this.branding;
            this.sound = value.sound === true;
            this.timeZone = typeof value.timeZone === 'string' ? value.timeZone : null;
            this.onmessage?.({data: JSON.stringify(value)});
          }
        };
        Object.defineProperty(window, 'PassBookCustomerDisplay', {value: bridge, configurable: false});
      })();
      """
}

@available(iOS 27.0, *)
@MainActor
final class CustomerSceneDelegate: NSObject, UIWindowSceneDelegate {
    var window: UIWindow?
    private var surface: SceneSurface?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene,
              let model = connectionOptions.sceneAccessoryUserInfo as? CustomerDisplayModel else { return }
        let window = UIWindow(windowScene: scene)
        let base = CustomerDisplayViewController(model: model)
        window.rootViewController = base
        window.makeKeyAndVisible()
        self.window = window
        let surface = SceneSurface(window: window, base: base)
        self.surface = surface
        SecondaryDisplayHosts.shared.add(surface, as: .outer)
    }

    func windowScene(_ windowScene: UIWindowScene, didUpdateEffectiveGeometry previousEffectiveGeometry: UIWindowScene.Geometry) {
        SecondaryDisplayHosts.shared.changed()
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        if let surface { SecondaryDisplayHosts.shared.remove(surface, from: .outer) }
        surface = nil
        window = nil
    }
}

@MainActor
private final class CustomerDisplayViewController: UIViewController, WKNavigationDelegate {
    private let model: CustomerDisplayModel
    private let fallbackView = UIView()
    private let symbol = UIImageView()
    private let titleLabel = UILabel()
    private var webView: WKWebView!
    private let trustedHost = "passbook.mobile"

    init(model: CustomerDisplayModel) {
        self.model = model
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func loadView() {
        let content = UIView()
        content.backgroundColor = .systemBackground
        content.accessibilityIdentifier = "passbook-customer-display"

        let userContent = WKUserContentController()
        userContent.addUserScript(WKUserScript(source: CustomerDisplayModel.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: ScannerDataStore.identifier)
        configuration.userContentController = userContent
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.isScrollEnabled = false
        webView.isHidden = true
        webView.translatesAutoresizingMaskIntoConstraints = false

        fallbackView.backgroundColor = .systemBackground
        fallbackView.translatesAutoresizingMaskIntoConstraints = false
        let stack = UIStackView(arrangedSubviews: [symbol, titleLabel])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 24
        stack.translatesAutoresizingMaskIntoConstraints = false
        symbol.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 88, weight: .regular)
        titleLabel.font = UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: .systemFont(ofSize: 34, weight: .semibold))
        titleLabel.textAlignment = .center
        titleLabel.numberOfLines = 2
        titleLabel.adjustsFontForContentSizeCategory = true
        fallbackView.addSubview(stack)
        content.addSubview(webView)
        content.addSubview(fallbackView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            webView.topAnchor.constraint(equalTo: content.topAnchor),
            webView.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            fallbackView.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            fallbackView.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            fallbackView.topAnchor.constraint(equalTo: content.topAnchor),
            fallbackView.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            stack.centerXAnchor.constraint(equalTo: fallbackView.safeAreaLayoutGuide.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: fallbackView.safeAreaLayoutGuide.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: fallbackView.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: fallbackView.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            symbol.heightAnchor.constraint(equalToConstant: 104),
        ])
        view = content
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        model.onChange = { [weak self] in self?.updateStatus() }
        updateStatus()
        loadDisplay()
    }

    private func loadDisplay() {
        let url = URL(string: "https://\(trustedHost)/scan?customer-display=1")!
        webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
    }

    private func updateStatus() {
        titleLabel.text = model.status.title
        titleLabel.accessibilityLabel = model.status.title
        symbol.image = UIImage(systemName: model.status.symbol)
        symbol.tintColor = model.status.color
        guard NavigationPolicy.isScannerPage(webView.url),
              let data = try? JSONSerialization.data(
                withJSONObject: model.bridgePayload
              ),
              let message = String(data: data, encoding: .utf8),
              let argumentData = try? JSONSerialization.data(withJSONObject: [message]),
              let argument = String(data: argumentData, encoding: .utf8) else { return }
        webView.evaluateJavaScript(
            "window.PassBookCustomerDisplay?.update(JSON.parse(\(argument)[0]))"
        )
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard navigationAction.targetFrame?.isMainFrame == true,
              let url = navigationAction.request.url,
              url.scheme == "https",
              url.host == trustedHost else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.isHidden = true
        fallbackView.isHidden = false
        loadDisplay()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.isHidden = false
        fallbackView.isHidden = true
        updateStatus()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        webView.isHidden = true
        fallbackView.isHidden = false
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        webView.isHidden = true
        fallbackView.isHidden = false
    }
}
