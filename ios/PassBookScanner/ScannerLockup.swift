import UIKit

/// The stacked PassBook Scanner lockup (asset `ScannerLockup`, vector, light and dark), at S 40 (the brand file draws S 32).
enum ScannerLockup {
    static let size = CGSize(width: 187.5, height: 205)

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
