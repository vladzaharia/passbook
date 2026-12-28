@preconcurrency import CoreNFC
import Foundation

struct TagReadResult: Sendable {
    let uid: String?
    let uidRandom: Bool
    let tech: String
    let ndef: TagRecordParser.Record?
    var type: String?
    var chip: String?
    var ndefWritable: Bool?
    var capacity: Int?
    var locked: Bool?
    var incomplete = false
    var capture: TagRecordParser.Capture?

    /// A `TagRead` of `src/shared/contracts/nfc-tag-read.ts`.
    var wire: [String: Any] { wire(recordEnabled: false) }

    func wire(recordEnabled: Bool) -> [String: Any] {
        var tag: [String: Any] = ["uidRandom": uidRandom, "tech": tech, "source": "native"]
        if incomplete { tag["incomplete"] = true }
        if let uid { tag["uid"] = uid }
        if let type { tag["type"] = type }
        if let chip { tag["chip"] = chip }
        if let ndefWritable { tag["ndefWritable"] = ndefWritable }
        if let capacity { tag["capacity"] = capacity }
        if let locked { tag["locked"] = locked }
        if let ndef { tag["ndef"] = ["type": ndef.type, "value": ndef.value] }
        if let capture {
            let valid = !incomplete && uid != nil && uid?.count != 16 && !uidRandom && tech == "a" && type == "type2"
            let state = valid ? capture.state : "malformed"
            if recordEnabled {
                var record = ["state": state, "location": "type2"]
                if state == "present" { record["bytes"] = capture.bytes }
                tag["record"] = record
            }
            if state != "absent" && (state != "present" || !recordEnabled) { tag["incomplete"] = true }
        }
        return tag
    }
}

/// One system sheet per read. iPhone and iPad read tags at desks only; there is no continuous mode.
@MainActor
final class TagReader: NSObject, NFCTagReaderSessionDelegate {
    private static var current: TagReader?
    private weak var owner: ScannerHardware?
    private var session: NFCTagReaderSession?
    private var timeout: Task<Void, Never>?
    private let id: String

    static var available: Bool { NFCTagReaderSession.readingAvailable }
    static var isActive: Bool { current != nil }

    static func start(owner: ScannerHardware, id: String, prompt: String, timeoutMs: Int) {
        guard available else { Log.bridge.error("tag.unavailable"); owner.onCancelled?(); return }
        NFCReader.stop()
        stop()
        let reader = TagReader(owner: owner, id: id)
        guard let session = NFCTagReaderSession(pollingOption: [.iso14443, .iso15693, .iso18092], delegate: reader, queue: nil) else {
            Log.bridge.error("tag.beginFailed")
            owner.onCancelled?()
            return
        }
        current = reader
        reader.session = session
        session.alertMessage = prompt
        reader.timeout = Task { @MainActor [weak reader] in
            try? await Task.sleep(for: .milliseconds(timeoutMs))
            guard !Task.isCancelled else { return }
            reader?.session?.invalidate(errorMessage: "Timed out.")
        }
        owner.setNFCReading(true)
        session.begin()
    }

    static func cancel(id: String) {
        guard current?.id == id else { return }
        stop()
    }

    static func stop() {
        guard let reader = current else { return }
        reader.session?.invalidate()
        reader.finish()
        reader.owner?.setNFCReading(false)
    }

    private init(owner: ScannerHardware, id: String) {
        self.owner = owner
        self.id = id
    }

    private func finish() {
        timeout?.cancel()
        timeout = nil
        session = nil
        if Self.current === self { Self.current = nil }
    }

    nonisolated func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
        Task { @MainActor in
            guard Self.current === self else { return }
            self.finish()
            self.owner?.setNFCReading(false)
            self.owner?.onCancelled?()
        }
    }

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        guard tags.count == 1, let first = tags.first else {
            session.alertMessage = "Hold one tag."
            session.restartPolling()
            return
        }
        // Core NFC calls back on its own queue and its types are not Sendable.
        nonisolated(unsafe) let session = session
        nonisolated(unsafe) let tag = first
        session.connect(to: tag) { error in
            guard error == nil else { session.invalidate(errorMessage: "Could not read the tag."); return }
            TagProbe.describe(tag) { result in
                guard let result else {
                    session.invalidate(errorMessage: "This tag type is not supported.")
                    return
                }
                Task { @MainActor in
                    guard Self.current === self else { return }
                    self.finish()
                    self.owner?.setNFCReading(false)
                    self.owner?.onTag?(self.id, result)
                }
                session.alertMessage = "Tag read."
                session.invalidate()
            }
        }
    }
}
