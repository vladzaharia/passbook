import AVFoundation
import UIKit
import WebKit

/// The page's camera request and the card shown when access is off in Settings.
@MainActor
final class CameraPermissionController {
    private weak var host: UIView?
    private let hardware: ScannerHardware
    private let isPageTrusted: () -> Bool
    private let reload: () -> Void
    private var card: UIView?
    private var dismissedFor: AVAuthorizationStatus?
    private var lastStatus = AVCaptureDevice.authorizationStatus(for: .video)

    init(hardware: ScannerHardware, isPageTrusted: @escaping () -> Bool, reload: @escaping () -> Void) {
        self.hardware = hardware
        self.isPageTrusted = isPageTrusted
        self.reload = reload
    }

    func attach(to view: UIView) { host = view }

    /// Access granted in Settings: drop the card and reload. A changed status re-arms a dismissed card.
    func recheck() {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        if dismissedFor != status { dismissedFor = nil }
        let shouldReload = CameraRecheck.shouldReload(previous: lastStatus, current: status)
        lastStatus = status
        guard shouldReload else { return }
        hide()
        reload()
    }

    func requestCapture(origin: WKSecurityOrigin, frame: WKFrameInfo, type: WKMediaCaptureType,
                        decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        guard type == .camera, NavigationPolicy.isBridgeOrigin(scheme: origin.protocol, host: origin.host, port: origin.port), frame.isMainFrame,
              UIApplication.shared.applicationState != .background else { decisionHandler(.deny); return }
        // The system alert leaves the app inactive while the grant arrives, so only a background app is refused.
        hardware.requestCameraPermission { [weak self] granted in
            guard let self, UIApplication.shared.applicationState != .background, self.isPageTrusted() else {
                decisionHandler(.deny); return
            }
            decisionHandler(granted ? .grant : .deny)
            self.lastStatus = AVCaptureDevice.authorizationStatus(for: .video)
            if !granted, AVCaptureDevice.authorizationStatus(for: .video) != .notDetermined { self.show() }
        }
    }

    private func hide() {
        card?.removeFromSuperview()
        card = nil
    }

    private func show() {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        guard card == nil, dismissedFor != status, let host else { return }
        card = CameraCard.install(in: host) { [weak self] in
            self?.dismissedFor = AVCaptureDevice.authorizationStatus(for: .video)
            self?.hide()
        }
    }
}
