import Foundation

/// Managed `dedicated` on a Scanner or Operator: the staff device is held in Autonomous Single App Mode,
/// the iOS counterpart of Android lock task. Pure decisions; the OS calls live in `GuidedAccessLock`.
enum DedicatedLock {
    static func holds(_ type: DeviceType?, dedicated: Bool) -> Bool {
        guard dedicated, let type else { return false }
        return type == .scanner || type == .operator
    }
}

/// Spaces out requests the OS keeps refusing (unmanaged or unsupervised device, no ASAM allowance), so a
/// refusal is retried on foreground or the read timer at most, never in a loop.
struct LockRequestBackoff {
    private let base: TimeInterval
    private let cap: TimeInterval
    private var failures = 0
    private var retryAt: Date?

    init(base: TimeInterval = 30, cap: TimeInterval = 900) {
        self.base = base
        self.cap = cap
    }

    func allows(at now: Date) -> Bool {
        guard let retryAt else { return true }
        return now >= retryAt
    }

    mutating func failed(at now: Date) {
        failures += 1
        retryAt = now.addingTimeInterval(min(cap, base * pow(2, Double(failures - 1))))
    }

    mutating func succeeded() {
        failures = 0
        retryAt = nil
    }
}
