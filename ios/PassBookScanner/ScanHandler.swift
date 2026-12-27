import Foundation
import UIKit

/// Arming, wedge and NFC reads, the scan queue and its ack/result gate: `start`, `stop`, `nfcRead`,
/// `scanAck`, `result`, and the `scanSettle` no-ops.
@MainActor
final class ScanHandler: BridgeHandler {
    let ops: Set<String> = ["start", "stop", "nfcRead", "scanAck", "result", "revise", "dropped"]
    let features = ["scanAck", "scanSettle"]

    private let hardware: ScannerHardware
    private let state: BridgeState
    private let emitter: BridgeEmitter
    private(set) var gate = ScanGate()
    /// The scanner is armed: keep the screen awake and let reads through.
    private(set) var armed = false {
        didSet { syncIdleTimer() }
    }
    /// A device-mode profile that holds the screen awake whether or not the scanner is armed.
    var keepsAwake = false {
        didSet { syncIdleTimer() }
    }
    private func syncIdleTimer() { UIApplication.shared.isIdleTimerDisabled = armed || keepsAwake }
    private var holdTimer: Task<Void, Never>?
    /// During a private capture, remember only the latest scanner state requested by this page.
    private var captureDesired: Bool?
    /// Runs after a stop so other handlers can fall back to their idle state.
    var onPause: (() -> Void)?

    init(hardware: ScannerHardware, state: BridgeState, emitter: BridgeEmitter) {
        self.hardware = hardware
        self.state = state
        self.emitter = emitter
        hardware.onRead = { [weak self] value, method in self?.sendScan(value, method: method) }
        hardware.onCancelled = { [weak self] in self?.emitter.emit(["event": "cancelled"]) }
    }

    var isBusy: Bool { gate.isBusy }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        switch message.op {
        case "start":
            guard message.ready, message.inForeground else { return }
            if hardware.sharedCaptureActive { captureDesired = true; return }
            guard !SharedCaptureExclusive.isHeld else { return }
            armed = true
            hardware.start()
        case "stop": pause()
        case "nfcRead":
            guard message.ready, armed, message.inForeground, !SharedCaptureExclusive.isHeld else { return }
            // The page has no busy handler for nfcRead: end it like an unavailable reader.
            if hardware.nfcReadUsesTagReader, isBusy || hardware.tagReading { hardware.onCancelled?(); return }
            hardware.readNFC()
        case "scanAck":
            guard let id = message.body["id"] as? String else { return }
            releaseGate(id: id, byAck: true)
        case "result":
            guard let id = message.body["id"] as? String,
                  let outcome = message.body["outcome"] as? String,
                  ["accepted", "rejected", "error"].contains(outcome) else { return }
            releaseGate(id: id, byAck: false)
        default:
            // revise, dropped (scanSettle): no pending ids and no native buzz here; the web view shows the verdict.
            return
        }
    }

    func helloReceived(_ message: BridgeMessage) {
        gate.ackEnabled = state.handshake.scanAck
        if captureDesired != nil { captureDesired = false }
    }

    /// No input resumes until the same native reader reports confirmed absence.
    func sharedCaptureChanged(_ active: Bool) {
        if active { captureDesired = armed; return }
        guard let desired = captureDesired else { return }
        captureDesired = nil
        guard desired, state.handshake.ready, state.inForeground() else { armed = false; return }
        armed = true
        hardware.start()
    }

    func pageStarted() {
        if captureDesired != nil { captureDesired = false }
        gate.ackEnabled = false
        armed = false
        resetScanState()
        hardware.stop()
    }

    func teardown() {
        if captureDesired != nil { captureDesired = false }
        armed = false
        resetScanState()
        hardware.stop()
    }

    func pause() {
        if captureDesired != nil { captureDesired = false }
        armed = false
        resetScanState()
        onPause?()
        guard !hardware.sharedCaptureActive else { return }
        hardware.stop()
        emitter.emit(["event": "cancelled"])
    }

    private func resetScanState() {
        holdTimer?.cancel()
        holdTimer = nil
        _ = gate.reset()
    }

    /// Sends the next queued scan once the app is not in the background. The Core NFC sheet leaves the app
    /// inactive, not backgrounded, and the web view is alive then, so reads are delivered directly.
    func pump() {
        guard state.handshake.ready, UIApplication.shared.applicationState != .background,
              let item = gate.takeNext() else { return }
        let id = item.id
        let limit = gate.holdLimit
        holdTimer?.cancel()
        holdTimer = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(limit))
            guard let self, !Task.isCancelled else { return }
            self.holdTimer = nil
            if self.gate.expire(id: id) { self.emitter.emit(["event": "timeout"]) }
            self.pump()
        }
        emitter.emit(item.event)
    }

    private func releaseGate(id: String, byAck: Bool) {
        guard gate.release(id: id, byAck: byAck) else { return }
        holdTimer?.cancel()
        holdTimer = nil
        pump()
    }

    private func sendScan(_ value: String, method: String) {
        guard !SharedCaptureExclusive.isHeld else { return }
        guard method == "wedge", value.utf8.count <= 2048,
              !value.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) || $0.value == 0x2028 || $0.value == 0x2029 }) else {
            Log.bridge.error("scan.invalid")
            return
        }
        guard state.handshake.ready, armed else {
            Log.bridge.error("scan.notArmed")
            emitter.emit(["event": "cancelled"])
            return
        }
        let id = UUID().uuidString
        let event: [String: Any] = ["event": "scan", "id": id, "readAt": Self.nowMs, "source": "barcode",
                                    "value": value, "method": method]
        enqueue(ScanGate.Item(id: id, source: method, dedupeKey: "\(method)|\(value)", event: event))
    }

    /// A tag read the web asked for, delivered through the same gate as every other scan.
    func sendTagScan(id: String, result: TagReadResult) {
        guard !SharedCaptureExclusive.isHeld else { return }
        guard state.handshake.ready, state.handshake.wireVersion == 2 else {
            Log.bridge.error("tag.notReady")
            emitter.emit(["event": "cancelled"])
            return
        }
        let event: [String: Any] = ["event": "scan", "id": id, "readAt": Self.nowMs, "source": "nfc-tag", "tag": result.wire(recordEnabled: state.handshake.tagReadRecord)]
        enqueue(ScanGate.Item(id: id, source: "nfc-tag", dedupeKey: nil, event: event))
    }

    private static var nowMs: Int { Int(Date().timeIntervalSince1970 * 1000) }

    private func enqueue(_ item: ScanGate.Item) {
        switch gate.enqueue(item, now: ProcessInfo.processInfo.systemUptime) {
        case .queued: pump()
        case .duplicate: Log.bridge.info("scan.duplicate")
        case .full:
            Log.bridge.error("scan.queueFull")
            emitter.emit(["event": "busy"])
        }
    }
}
