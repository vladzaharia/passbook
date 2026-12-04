import UIKit

/// Guided Access as the OS reports it. Autonomous Single App Mode (supervised, app allowed by MDM) is asked
/// for through `requestGuidedAccessSession`; unmanaged, only staff can start Guided Access. The reported
/// state is always the OS's: `asam` only while the OS has the session on and accepted our request.
@MainActor
final class GuidedAccessLock: DeviceLocking {
    private var asamAccepted = false
    private let isOn: () -> Bool
    private let session: (Bool, @escaping @Sendable (Bool) -> Void) -> Void

    init(isOn: @escaping () -> Bool = { UIAccessibility.isGuidedAccessEnabled },
         session: @escaping (Bool, @escaping @Sendable (Bool) -> Void) -> Void = { enabled, done in
             UIAccessibility.requestGuidedAccessSession(enabled: enabled, completionHandler: done)
         }) {
        self.isOn = isOn
        self.session = session
    }

    var state: (lock: DeviceModeLock, support: DeviceModeLockSupport) {
        guard isOn() else {
            asamAccepted = false
            return (.none, .manual)
        }
        return asamAccepted ? (.asam, .auto) : (.guided, .manual)
    }

    func request() async -> Bool {
        guard !isOn() else { return true }
        let accepted = await withCheckedContinuation { continuation in session(true) { continuation.resume(returning: $0) } }
        asamAccepted = accepted
        return accepted
    }

    func end() async {
        guard asamAccepted else { return }
        asamAccepted = false
        _ = await withCheckedContinuation { continuation in session(false) { continuation.resume(returning: $0) } }
    }
}
