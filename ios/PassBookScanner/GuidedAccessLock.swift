import UIKit

/// Guided Access as the OS reports it. Autonomous Single App Mode (supervised, app allowed by MDM) is asked
/// for through `requestGuidedAccessSession`; unmanaged, only staff can start Guided Access. The reported
/// state is always the OS's: `asam` only while the OS has the session on and accepted our request.
@MainActor
final class GuidedAccessLock: DeviceLocking {
    private static let key = "mobile.passbook.deviceMode.asamEntered"
    private let defaults: UserDefaults
    /// Whether this app entered ASAM. Kept across launches, so a relaunch reports the true state and can end it.
    private var asamEntered: Bool {
        get { defaults.bool(forKey: Self.key) }
        set { defaults.set(newValue, forKey: Self.key) }
    }
    private let isOn: () -> Bool
    private let session: (Bool, @escaping @Sendable (Bool) -> Void) -> Void

    init(defaults: UserDefaults = .standard,
         isOn: @escaping () -> Bool = { UIAccessibility.isGuidedAccessEnabled },
         session: @escaping (Bool, @escaping @Sendable (Bool) -> Void) -> Void = { enabled, done in
             UIAccessibility.requestGuidedAccessSession(enabled: enabled, completionHandler: done)
         }) {
        self.defaults = defaults
        self.isOn = isOn
        self.session = session
    }

    var state: (lock: DeviceModeLock, support: DeviceModeLockSupport) {
        guard isOn() else {
            asamEntered = false
            return (.none, .manual)
        }
        return asamEntered ? (.asam, .auto) : (.guided, .manual)
    }

    /// Always asks the OS unless the session is already ours: Guided Access that staff started is not ASAM.
    func request() async -> Bool {
        if isOn(), asamEntered { return true }
        let accepted = await withCheckedContinuation { continuation in session(true) { continuation.resume(returning: $0) } }
        asamEntered = accepted && isOn()
        return asamEntered
    }

    /// Ends the session this app entered, also after a relaunch. Guided Access staff started stays.
    func end() async {
        guard asamEntered else { return }
        // The flag outlives the call until the OS answers, so a kill in between still relaunches knowing it.
        let ended = await withCheckedContinuation { continuation in session(false) { continuation.resume(returning: $0) } }
        // A refused end keeps the flag, so the next start or release tries again instead of reading as staff Guided Access.
        if ended || !isOn() { asamEntered = false } else { Log.bridge.error("guidedAccess.endRefused") }
    }
}
