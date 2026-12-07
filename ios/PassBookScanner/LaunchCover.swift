import UIKit

/// Native loading state from launch until the page is up: the app colour and the stacked Scanner lockup.
enum LaunchCover {
    /// Past this with no page load and no hello, the Reload overlay replaces the cover.
    static let timeoutSeconds = 20

    @MainActor
    static func install(in view: UIView) -> UIView {
        let cover = UIView()
        cover.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
        cover.accessibilityIdentifier = "scannerLaunchCover"
        cover.translatesAutoresizingMaskIntoConstraints = false
        let mark = ScannerLockup.makeView()
        cover.addSubview(mark)
        view.addSubview(cover)
        NSLayoutConstraint.activate([
            cover.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            cover.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            cover.topAnchor.constraint(equalTo: view.topAnchor),
            cover.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            mark.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
        ])
        return cover
    }

    /// Fades out over the page; nothing under it moves.
    @MainActor
    static func remove(_ cover: UIView) {
        UIView.animate(withDuration: 0.15, animations: { cover.alpha = 0 }, completion: { _ in cover.removeFromSuperview() })
    }
}
