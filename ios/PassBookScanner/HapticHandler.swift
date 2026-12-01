import UIKit

/// The web's `haptic` pulse pattern as system feedback.
@MainActor
final class HapticHandler: BridgeHandler {
    let ops: Set<String> = ["haptic"]
    let features: [String] = []

    enum Kind { case tap, system, warning, error }

    /// The web's pulse pattern, as the nearest system feedback: one short pulse, one long (system), two, three or more.
    /// At most 8 entries, each 0 to 500 ms; anything else is dropped.
    static func kind(_ pattern: [Int]) -> Kind? {
        guard !pattern.isEmpty, pattern.count <= 8, pattern.allSatisfy({ (0...500).contains($0) }) else { return nil }
        let pulses = (pattern.count + 1) / 2
        if pulses == 1 { return pattern[0] >= 100 ? .system : .tap }
        return pulses == 2 ? .warning : .error
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard let pattern = message.body["pattern"] as? [Int], let kind = Self.kind(pattern) else { return }
        switch kind {
        case .tap: UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case .system: UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
        case .warning: UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case .error: UINotificationFeedbackGenerator().notificationOccurred(.error)
        }
    }
}
