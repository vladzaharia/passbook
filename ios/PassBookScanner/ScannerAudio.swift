import AVFoundation

protocol AudioSessionControlling {
    func setCategory(_ category: AVAudioSession.Category, options: AVAudioSession.CategoryOptions) throws
    func setActive(_ active: Bool, options: AVAudioSession.SetActiveOptions) throws
}

extension AVAudioSession: AudioSessionControlling {
    func setCategory(_ category: AVAudioSession.Category, options: AVAudioSession.CategoryOptions) throws {
        try setCategory(category, mode: .default, options: options)
    }
}

/// What happened to the shared audio session, reduced to what the decision needs.
enum AudioEvent: Equatable {
    case interruptionBegan
    case interruptionEnded(shouldResume: Bool)
    case routeChange(AVAudioSession.RouteChangeReason)

    init?(_ notification: Notification) {
        let info = notification.userInfo
        switch notification.name {
        case AVAudioSession.interruptionNotification:
            guard let raw = info?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return nil }
            if type == .began { self = .interruptionBegan; return }
            let options = AVAudioSession.InterruptionOptions(rawValue: info?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            self = .interruptionEnded(shouldResume: options.contains(.shouldResume))
        case AVAudioSession.routeChangeNotification:
            guard let raw = info?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return nil }
            self = .routeChange(reason)
        default:
            return nil
        }
    }

    /// Reactivate after an interruption that allows it, and when the route or category changed under us.
    var shouldReactivate: Bool {
        switch self {
        case .interruptionBegan: return false
        case .interruptionEnded(let shouldResume): return shouldResume
        case .routeChange(let reason):
            return [.oldDeviceUnavailable, .newDeviceAvailable, .categoryChange, .override].contains(reason)
        }
    }
}

/// Playback category so the web scanner's sounds play with the ringer switch off. Other audio is not mixed:
/// the scanner's verdict sound must be heard. Camera capture is unaffected (video only).
struct ScannerAudio {
    let session: AudioSessionControlling

    init(session: AudioSessionControlling = AVAudioSession.sharedInstance()) { self.session = session }

    func activate() {
        do {
            try session.setCategory(.playback, options: [])
            try session.setActive(true, options: [])
        } catch {
            Log.bridge.error("audio.activate.failed")
        }
    }

    func deactivate() {
        do { try session.setActive(false, options: .notifyOthersOnDeactivation) } catch { Log.bridge.error("audio.deactivate.failed") }
    }
}
