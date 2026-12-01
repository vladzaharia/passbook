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
