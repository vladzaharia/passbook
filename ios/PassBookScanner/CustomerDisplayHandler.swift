import UIKit

/// The camera-capture customer display: `customerBranding` and `customerStatus`, and the `customerDisplay` capability.
@MainActor
final class CustomerDisplayHandler: BridgeHandler {
    let ops: Set<String> = ["customerBranding", "customerStatus"]
    let features: [String] = []

    let model = CustomerDisplayModel()
    var status: CustomerScanStatus { model.status }
    private var registration: AnyObject?
    private var expiry: Task<Void, Never>?
    private var generation = 0
    private let isArmed: () -> Bool

    init(isArmed: @escaping () -> Bool) { self.isArmed = isArmed }

    private weak var accessoryHost: UIViewController?
    private(set) var externalDisplayAllowed = true

    /// A locked device type (D-K3) turns the external display off: the accessory is dropped, and registered
    /// again when the type leaves the lock. UNVERIFIED on a device: that dropping `registration` ends the
    /// accessory scene (the SDK documents no explicit unregister).
    func setExternalDisplayAllowed(_ allowed: Bool) {
        guard allowed != externalDisplayAllowed else { return }
        externalDisplayAllowed = allowed
        setStatus(.ready)
        if allowed { if let accessoryHost { registerAccessory(on: accessoryHost) } } else { registration = nil }
    }

    func registerAccessory(on controller: UIViewController) {
        accessoryHost = controller
        guard externalDisplayAllowed, #available(iOS 27.1, *) else { return }
        let configuration = UISceneConfiguration()
        configuration.delegateClass = CustomerSceneDelegate.self
        let accessory = UISceneAccessory.cameraCapture(
            sceneConfiguration: configuration,
            userInfo: model,
        )
        registration = controller.registerSceneAccessory(accessory)
    }

    func capabilityFields() -> [String: Any] { ["customerDisplay": capabilities()] }

    private func capabilities() -> [String: Any] {
        guard #available(iOS 27.1, *) else {
            return ["supported": false, "available": false, "active": false]
        }
        let registration = registration as? UISceneAccessoryRegistration
        let available = registration?.isAvailable ?? false
        let active = available && (registration?.isEnabled ?? false)
        return ["supported": true, "available": available, "active": active]
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        switch message.op {
        case "customerBranding":
            guard message.ready,
                  let payload = message.body["branding"] as? [String: Any],
                  let branding = CustomerDisplayBranding(payload: payload) else { return }
            model.sound = CustomerDisplayModel.soundFlag(in: message.body)
            model.timeZone = CustomerDisplayModel.timeZone(in: message.body)
            model.branding = branding
        default:
            guard message.ready, isArmed(), message.inForeground,
                  let status = message.body["status"] as? String else { return }
            let display = capabilities()
            guard display["supported"] as? Bool == true,
                  display["available"] as? Bool == true else { return }
            switch status {
            case "ready": setStatus(.ready)
            case "checking": setStatus(.checking)
            case "accepted": setStatus(.accepted, expiresAfter: .seconds(4))
            case "checkedOut": setStatus(.checkedOut, expiresAfter: .seconds(4))
            case "rejected": setStatus(.rejected, expiresAfter: .seconds(6))
            case "failed": setStatus(.failed, expiresAfter: .seconds(6))
            default: return
            }
        }
    }

    func pageStarted() { setStatus(.ready) }

    func setStatus(_ status: CustomerScanStatus, expiresAfter: Duration? = nil) {
        expiry?.cancel()
        expiry = nil
        generation += 1
        let current = generation
        model.status = status
        guard let expiresAfter else { return }
        expiry = Task { @MainActor [weak self] in
            try? await Task.sleep(for: expiresAfter)
            guard let self, !Task.isCancelled, self.generation == current else { return }
            self.expiry = nil
            self.model.status = .ready
        }
    }
}
