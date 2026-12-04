import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    @MainActor
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        ScannerDataStore.excludeFromBackup()
        ScannerDataStore.purgeLegacyOnce()
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = connectingSceneSession.role == .windowExternalDisplayNonInteractive
            ? ExternalDisplaySceneDelegate.self : SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        // One scanner per app: a second window would act as the same paired device and share the NFC readers.
        let controller: UIViewController = ScannerViewController.primary == nil ? ScannerViewController() : SecondWindowViewController()
        window.rootViewController = controller
        (controller as? ScannerViewController)?.sceneConnected(scene)
        if let link = connectionOptions.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb })?.webpageURL {
            if let scanner = controller as? ScannerViewController { scanner.coldLink(link) } else { ScannerViewController.primary?.receiveLink(link) }
        }
        window.makeKeyAndVisible()
        self.window = window
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        guard userActivity.activityType == NSUserActivityTypeBrowsingWeb, let url = userActivity.webpageURL else { return }
        // A second window has no scanner: its links go to the one scanner the app has.
        ((window?.rootViewController as? ScannerViewController) ?? ScannerViewController.primary)?.receiveLink(url)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        (window?.rootViewController as? ScannerViewController)?.pause()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        let controller = window?.rootViewController as? ScannerViewController
        controller?.refreshCapabilities()
        controller?.pump()
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        let controller = window?.rootViewController as? ScannerViewController
        controller?.sceneDisconnected(scene)
        controller?.teardown()
        window = nil
    }
}

private final class SecondWindowViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let label = UILabel()
        label.text = "The scanner is open in another window."
        label.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17))
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            label.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
        ])
    }
}
