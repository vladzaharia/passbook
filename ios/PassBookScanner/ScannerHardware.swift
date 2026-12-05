import AVFoundation
import CoreHaptics
import Foundation
import GameController
import UIKit
import ProximityReader

@MainActor
final class ScannerHardware {
    var onChange: (() -> Void)?
    var onRead: ((String, String) -> Void)?
    var onTag: ((String, TagReadResult) -> Void)?
    var onCancelled: (() -> Void)?
    var tagsEnabled = false
    private(set) var readingNFC = false

    private nonisolated(unsafe) var keyboardObservers: [NSObjectProtocol] = []

    init() {
        // A wedge scanner appears as a hardware keyboard; report it when it connects or goes away.
        startTagReader = { [weak self] id, prompt, timeoutMs in
            guard let self else { return }
            TagReader.start(owner: self, id: id, prompt: prompt, timeoutMs: timeoutMs)
        }
        startLegacyNFC = { [weak self] in
            guard let self else { return }
            NFCReader.start(owner: self)
        }
        for name in [NSNotification.Name.GCKeyboardDidConnect, .GCKeyboardDidDisconnect] {
            let token = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.onChange?() }
            }
            keyboardObservers.append(token)
        }
        // An external camera can come and go; the list is cached between these.
        for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification] {
            let token = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    self?.cachedCameras = nil
                    self?.onChange?()
                }
            }
            keyboardObservers.append(token)
        }
    }

    private var cachedCameras: [HardwareMap.Camera]?
    var tagSessionActive = false
    var tagReading: Bool { TagReader.isActive || tagSessionActive }

    deinit { keyboardObservers.forEach { NotificationCenter.default.removeObserver($0) } }

    var capabilities: [String: Any] {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        return [
            "platform": "ios",
            "appVersion": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1",
            "camera": ["available": AVCaptureDevice.default(for: .video) != nil, "permission": permission(status)],
            "keyboard": ["supported": true, "connected": keyboardConnected, "connectionObservable": true],
            "nfc": ["available": NFCReader.available, "reading": readingNFC, "formats": nfcFormats, "continuous": false],
            "vas": ["deviceSupported": PaymentCardReader.isSupported, "available": false, "reader": "proximityReader", "reason": "Wallet VAS needs Apple reader entitlement, a supported payment provider, and server verification."],
            "externalReader": ["mode": "keyboard", "connected": keyboardConnected],
            "customerDisplay": ["supported": false, "available": false, "active": false],
            "haptics": CHHapticEngine.capabilitiesForHardware().supportsHaptics,
            "hardware": HardwareMap.entries(hardwareInput(permission(status)))
        ]
    }

    private var keyboardConnected: Bool { GCKeyboard.coalesced != nil }

    private func hardwareInput(_ cameraPermission: String) -> HardwareMap.Input {
        let types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera, .builtInUltraWideCamera,
                                                   .builtInTelephotoCamera, .external]
        let cameras = cachedCameras ?? AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .unspecified)
            .devices.map { device in
                let facing = device.deviceType == .external ? "external"
                    : device.position == .front ? "front" : device.position == .back ? "back" : "external"
                return HardwareMap.Camera(facing: facing, name: device.localizedName)
            }
        cachedCameras = cameras
        let keyboard = GCKeyboard.coalesced.map { $0.vendorName ?? "Keyboard" }
        return HardwareMap.Input(cameras: cameras, cameraPermission: cameraPermission, nfcAvailable: NFCReader.available,
                                 nfcReading: readingNFC, keyboardNames: keyboard.map { [$0] } ?? [],
                                 haptics: CHHapticEngine.capabilitiesForHardware().supportsHaptics, speaker: true)
    }

    private var nfcFormats: [String] {
        guard NFCReader.available else { return [] }
        // The TAG entitlement is not detectable at runtime (no public API; embedded.mobileprovision is absent
        // from App Store builds), so check-archive.sh verifies it at build time. Without it begin() fails and the
        // read answers cancelled.
        return tagsEnabled && tagReadingAvailable() ? ["ndef", "tag-uid"] : ["ndef"]
    }

    func start() { onChange?() }
    func stop() {
        if readingNFC { onCancelled?() }
        setNFCReading(false)
        NFCReader.stop()
        TagReader.stop()
        onChange?()
    }
    func setNFCReading(_ value: Bool) {
        readingNFC = value
        onChange?()
    }
    /// Seams for tests; the defaults are Core NFC.
    var tagReadingAvailable: () -> Bool = { TagReader.available }
    var startTagReader: (String, String, Int) -> Void = { _, _, _ in }
    var startLegacyNFC: () -> Void = {}
    /// Tag reading (uid, tech) is on for this page: `nfcRead` then goes through the tag reader, not the NDEF session.
    var nfcReadUsesTagReader: Bool { tagsEnabled && tagReadingAvailable() }
    func readNFC() {
        if nfcReadUsesTagReader { readTag(id: UUID().uuidString, prompt: Self.nfcReadPrompt, timeoutMs: Self.nfcReadTimeoutMs) } else { startLegacyNFC() }
    }
    static let nfcReadPrompt = "Hold near a supported NFC tag."
    static let nfcReadTimeoutMs = 60000
    func readTag(id: String, prompt: String, timeoutMs: Int) { startTagReader(id, prompt, timeoutMs) }
    func cancelTag(id: String) { TagReader.cancel(id: id) }
    func requestCameraPermission(_ completion: @escaping @MainActor @Sendable (Bool) -> Void) {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        if status == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { granted in
                Task { @MainActor in self.onChange?(); completion(granted) }
            }
        } else {
            completion(status == .authorized)
        }
    }

    private func permission(_ status: AVAuthorizationStatus) -> String {
        switch status {
        case .notDetermined: "prompt"
        case .authorized: "granted"
        case .denied: "denied"
        case .restricted: "restricted"
        @unknown default: "unavailable"
        }
    }
}
