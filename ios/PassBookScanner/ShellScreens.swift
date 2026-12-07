import UIKit

/// About and settings: the stacked lockup on top, version facts below.
enum ShellScreens {
    static var versionText: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "Version \(version) (\(build))"
    }

    /// DEBUG only: `-PASSBOOK_DEBUG_SCREEN about|settings` opens the screen over the scanner for simulator checks.
    @MainActor
    static func presentDebugScreen(from host: UIViewController) {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-PASSBOOK_DEBUG_SCREEN"), args.indices.contains(i + 1) else { return }
        let screen: UIViewController
        switch args[i + 1] {
        case "about": screen = AboutViewController()
        case "settings": screen = SettingsViewController(style: .insetGrouped)
        default: return
        }
        let nav = UINavigationController(rootViewController: screen)
        nav.modalPresentationStyle = .fullScreen
        DispatchQueue.main.async { host.present(nav, animated: false) }
        #endif
    }
}

final class AboutViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        title = "About"
        view.backgroundColor = .systemBackground
        view.accessibilityIdentifier = "scannerAbout"
        let version = UILabel()
        version.text = ShellScreens.versionText
        version.font = .preferredFont(forTextStyle: .footnote)
        version.adjustsFontForContentSizeCategory = true
        version.textColor = .secondaryLabel
        let stack = UIStackView(arrangedSubviews: [ScannerLockup.makeView(), version])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 24
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
        ])
    }
}

final class SettingsViewController: UITableViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Settings"
        tableView.accessibilityIdentifier = "scannerSettings"
        tableView.allowsSelection = false
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "row")
        let header = UIView(frame: CGRect(x: 0, y: 0, width: 0, height: ScannerLockup.size.height + 48))
        let lockup = ScannerLockup.makeView()
        header.addSubview(lockup)
        NSLayoutConstraint.activate([
            lockup.centerXAnchor.constraint(equalTo: header.centerXAnchor),
            lockup.centerYAnchor.constraint(equalTo: header.centerYAnchor),
        ])
        tableView.tableHeaderView = header
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { 1 }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
        var content = cell.defaultContentConfiguration()
        content.text = ShellScreens.versionText
        cell.contentConfiguration = content
        return cell
    }
}
