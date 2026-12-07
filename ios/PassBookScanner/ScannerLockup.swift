import UIKit

/// The stacked PassBook Scanner lockup (asset `ScannerLockup`, vector, light and dark), at the size the brand file draws it.
enum ScannerLockup {
    static let size = CGSize(width: 150, height: 170)

    @MainActor
    static func makeView() -> UIImageView {
        let view = UIImageView(image: UIImage(named: "ScannerLockup"))
        view.contentMode = .scaleAspectFit
        view.isAccessibilityElement = true
        view.accessibilityLabel = "PassBook Scanner"
        view.accessibilityTraits = .image
        view.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            view.widthAnchor.constraint(equalToConstant: size.width),
            view.heightAnchor.constraint(equalToConstant: size.height),
        ])
        return view
    }
}
