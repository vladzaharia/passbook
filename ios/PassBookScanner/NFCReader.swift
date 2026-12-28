@preconcurrency import CoreNFC
import Foundation

/// The legacy NDEF-only read: a tag session (the `TAG` entitlement; `NDEF` is disallowed from SDK 27 on iOS 17.4+)
/// that reads the first Text or URI record through the tag's NDEF interface and answers it without a UID.
@MainActor
final class NFCReader: NSObject, NFCTagReaderSessionDelegate {
    private static var current: NFCReader?
    private weak var owner: ScannerHardware?
    private var session: NFCTagReaderSession?

    static var available: Bool { NFCTagReaderSession.readingAvailable }
    static var isActive: Bool { current != nil }

    static func start(owner: ScannerHardware) {
        guard available else { owner.onCancelled?(); return }
        current?.session?.invalidate()
        let reader = NFCReader(owner: owner)
        guard let session = NFCTagReaderSession(pollingOption: [.iso14443, .iso15693, .iso18092], delegate: reader, queue: nil) else {
            Log.bridge.error("nfc.beginFailed")
            owner.onCancelled?()
            return
        }
        current = reader
        reader.session = session
        session.alertMessage = "Hold near a supported NFC tag."
        owner.setNFCReading(true)
        session.begin()
    }

    static func stop() {
        current?.session?.invalidate()
        current?.session = nil
        current = nil
    }

    private init(owner: ScannerHardware) { self.owner = owner }

    nonisolated func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
        Task { @MainActor in
            guard Self.current === self else { return }
            Self.current = nil
            self.session = nil
            self.owner?.setNFCReading(false)
            if let readerError = error as? NFCReaderError, readerError.code == .readerSessionInvalidationErrorUserCanceled { return }
            self.owner?.onCancelled?()
        }
    }

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        guard tags.count == 1, let first = tags.first, let basics = TagProbe.basics(first) else {
            session.alertMessage = "Hold one supported tag."
            session.restartPolling()
            return
        }
        // Core NFC calls back on its own queue and its types are not Sendable.
        nonisolated(unsafe) let session = session
        nonisolated(unsafe) let tag = first
        nonisolated(unsafe) let ndefTag = basics.ndef
        session.connect(to: tag) { error in
            guard error == nil else { session.restartPolling(); return }
            ndefTag.queryNDEFStatus { status, _, error in
                guard error == nil, status != .notSupported else { Self.retry(session); return }
                ndefTag.readNDEF { message, error in
                    let record = error == nil ? message?.records.lazy.compactMap { payload -> TagRecordParser.Record? in
                        let decoded = Self.decode(payload)
                        if decoded == nil { Log.bridge.error("nfc.ndefRecordSkipped") }
                        return decoded
                    }.first : nil
                    guard let record else { Self.retry(session); return }
                    Task { @MainActor in
                        guard Self.current === self else { return }
                        Self.current = nil
                        self.session = nil
                        self.owner?.setNFCReading(false)
                        self.owner?.onTag?(UUID().uuidString, TagReadResult(uid: nil, uidRandom: false, tech: "unknown", ndef: record))
                    }
                    session.invalidate()
                }
            }
        }
    }

    private nonisolated static func retry(_ session: NFCTagReaderSession) {
        session.alertMessage = "No readable record. Try another tag."
        session.restartPolling()
    }

    nonisolated static func decode(_ record: NFCNDEFPayload) -> TagRecordParser.Record? {
        TagRecordParser.record(wellKnown: record.typeNameFormat == .nfcWellKnown, type: record.type, payload: record.payload, maxBytes: TagRecordParser.maxTagNDEFBytes)
    }
}
