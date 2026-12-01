import UIKit

/// The dismissible "camera is off" card with an Open Settings button.
enum CameraCard {
    @MainActor
    static func install(in view: UIView, onDismiss: @escaping () -> Void) -> UIView {
        let label = UILabel()
        label.text = "Camera is off for PassBook Scanner."
        label.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 15))
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        let settings = UIButton(type: .system)
        settings.setTitle("Open Settings", for: .normal)
        settings.accessibilityIdentifier = "scannerOpenSettings"
        settings.addAction(UIAction { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }, for: .touchUpInside)
        let dismiss = UIButton(type: .system)
        dismiss.setTitle("Dismiss", for: .normal)
        dismiss.accessibilityIdentifier = "scannerCameraDismiss"
        dismiss.addAction(UIAction { _ in onDismiss() }, for: .touchUpInside)
        let buttons = UIStackView(arrangedSubviews: [settings, dismiss])
        buttons.spacing = 24
        let stack = UIStackView(arrangedSubviews: [label, buttons])
        stack.axis = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        let card = UIView()
        card.backgroundColor = .secondarySystemBackground
        card.layer.cornerRadius = 12
        card.accessibilityIdentifier = "scannerCameraCard"
        card.isAccessibilityElement = false
        card.accessibilityLabel = label.text
        card.accessibilityElements = [label, settings, dismiss]
        card.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)
        view.addSubview(card)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12),
            card.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            card.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            card.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
        ])
        return card
    }
}
