import UIKit

/// The full-screen "could not load" overlay with a Reload button.
enum LoadErrorOverlay {
    @MainActor
    static func install(in view: UIView, message: String, onRetry: @escaping () -> Void) -> UIView {
        let label = UILabel()
        label.text = message
        label.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17))
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center

        let retryButton = UIButton(type: .system)
        retryButton.setTitle("Reload scanner", for: .normal)
        retryButton.titleLabel?.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17))
        retryButton.titleLabel?.adjustsFontForContentSizeCategory = true
        retryButton.accessibilityIdentifier = "scannerLoadRetry"
        retryButton.addAction(UIAction { _ in onRetry() }, for: .touchUpInside)

        let legal = UIStackView(arrangedSubviews: [
            legalButton("Terms", url: "https://passbook.mobile/terms", id: "scannerTerms"),
            legalButton("Privacy", url: "https://passbook.mobile/privacy", id: "scannerPrivacy"),
        ])
        legal.axis = .horizontal
        legal.spacing = 24

        let stack = UIStackView(arrangedSubviews: [label, retryButton, legal])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false

        let overlay = UIView()
        overlay.backgroundColor = .systemBackground
        overlay.accessibilityIdentifier = "scannerLoadError"
        overlay.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(stack)
        view.addSubview(overlay)

        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            overlay.topAnchor.constraint(equalTo: view.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: overlay.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: overlay.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            stack.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
        ])
        return overlay
    }

    @MainActor
    private static func legalButton(_ title: String, url: String, id: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .systemFont(ofSize: 13))
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.accessibilityIdentifier = id
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        button.addAction(UIAction { _ in
            if let target = URL(string: url) { UIApplication.shared.open(target) }
        }, for: .touchUpInside)
        return button
    }
}
