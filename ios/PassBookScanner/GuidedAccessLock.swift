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
        // A flag left from a run whose session ended while the app was gone is stale; the OS is the truth at launch.
        enteredBeforeLaunch = asamEntered
        if !isOn() { asamEntered = false }
        wasOn = isOn()
    }

    /// Whether the OS last reported Guided Access on. Only a real on-to-off change may clear `asamEntered`.
    private var wasOn = false
    /// In memory only: the persisted flag was set before the launch clear, so a refusal while the session is on is ours.
    private var enteredBeforeLaunch = false

    /// The system's Guided Access status changed. The only place the flag clears from the OS, and only on a
    /// transition from on to off: an OS that lags right after our request must not erase it.
    func statusChanged() {
        let on = isOn()
        if wasOn, !on { asamEntered = false; enteredBeforeLaunch = false }
        wasOn = on
    }

    var state: (lock: DeviceModeLock, support: DeviceModeLockSupport) {
        guard isOn() else { return (.none, .manual) }
        return asamEntered ? (.asam, .auto) : (.guided, .manual)
    }

    /// Always asks the OS unless the session is already ours: Guided Access that staff started is not ASAM.
    func request() async -> Bool {
        if isOn(), asamEntered { return true }
        let accepted = await withCheckedContinuation { continuation in session(true) { continuation.resume(returning: $0) } }
        // A refusal while the session is on claims it only when the launch clear erased our own flag (the OS lagged).
        if accepted { asamEntered = true; enteredBeforeLaunch = false } else if isOn(), enteredBeforeLaunch { asamEntered = true; enteredBeforeLaunch = false } else { asamEntered = false }
        wasOn = isOn()
        return accepted
    }

    /// Ends the session this app entered, also after a relaunch. Guided Access staff started stays.
    func end() async {
        guard asamEntered else { return }
        // The flag outlives the call until the OS answers, so a kill in between still relaunches knowing it.
        let ended = await withCheckedContinuation { continuation in session(false) { continuation.resume(returning: $0) } }
        // A refused end keeps the flag, so the next start or release tries again instead of reading as staff Guided Access.
        if ended || !isOn() { asamEntered = false; enteredBeforeLaunch = false; wasOn = false } else { Log.bridge.error("guidedAccess.endRefused") }
    }
}
