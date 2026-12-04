@preconcurrency import CoreNFC
import Foundation

/// The wall clock and `Task.sleep`, for the tag session's timers.
@MainActor
struct SystemTagSessionClock: TagSessionClock {
    private final class Timer: TagSessionTimer {
        let task: Task<Void, Never>
        init(_ task: Task<Void, Never>) { self.task = task }
        func cancel() { task.cancel() }
    }

    var nowMs: Int { Int(Date().timeIntervalSince1970 * 1000) }

    private static let origin = ContinuousClock.now

    var monotonicMs: Int {
        let parts = (ContinuousClock.now - Self.origin).components
        return Int(parts.seconds) * 1000 + Int(parts.attoseconds / 1_000_000_000_000_000)
    }

    func after(ms: Int, _ action: @escaping @MainActor () -> Void) -> TagSessionTimer {
        Timer(Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(ms))
            guard !Task.isCancelled else { return }
            action()
        })
    }
}

/// The Core NFC side of the tag session: one `NFCTagReaderSession` for any tag type, held open after the first
/// tag until the machine invalidates it.
@MainActor
final class CoreNFCTagSession: NSObject, TagSessionPort, NFCTagReaderSessionDelegate {
    private weak var events: TagSessionEvents?
    private var session: NFCTagReaderSession?
    private let prompt: String

    static var available: Bool { NFCTagReaderSession.readingAvailable }

    /// Nil when the device cannot read tags or the system refuses the session.
    static func make(prompt: String, events: TagSessionEvents) -> TagSessionPort? {
        guard available else { return nil }
        NFCReader.stop()
        TagReader.stop()
        let port = CoreNFCTagSession(prompt: prompt, events: events)
        guard let session = NFCTagReaderSession(pollingOption: [.iso14443, .iso15693, .iso18092], delegate: port, queue: nil) else {
            Log.bridge.error("tagSession.beginFailed")
            return nil
        }
        session.alertMessage = prompt
        port.session = session
        return port
    }

    private init(prompt: String, events: TagSessionEvents) {
        self.prompt = prompt
        self.events = events
    }

    func begin() { session?.begin() }
    func restartPolling() { session?.restartPolling() }
    func setAlert(_ message: String) { session?.alertMessage = message }

    func invalidate(message: String?) {
        guard let session else { return }
        self.session = nil
        if let message { session.invalidate(errorMessage: message) } else { session.invalidate() }
    }

    nonisolated func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
        Task { @MainActor in
            guard self.session != nil else { return }
            self.session = nil
            self.events?.portEnded()
        }
    }

    nonisolated func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        guard tags.count == 1, let first = tags.first else {
            session.alertMessage = "Hold one tag."
            session.restartPolling()
            return
        }
        nonisolated(unsafe) let session = session
        nonisolated(unsafe) let tag = first
        session.connect(to: tag) { error in
            guard error == nil else { session.invalidate(errorMessage: "Could not read the tag."); return }
            TagProbe.describe(tag) { result in
                guard let result else { session.invalidate(errorMessage: "This tag type is not supported."); return }
                Task { @MainActor in
                    guard self.session != nil else { return }
                    self.events?.portDetected(CoreNFCHeldTag(tag: tag, read: result))
                }
            }
        }
    }
}

/// A connected tag. Only ISO 7816 exchanges are relayed (Type 4 and DESFire); every other tag type fails the
/// exchange, which the machine reports as a refusal.
final class CoreNFCHeldTag: HeldTag {
    let tag: NFCTag
    let read: TagReadResult

    init(tag: NFCTag, read: TagReadResult) {
        self.tag = tag
        self.read = read
    }

    func transceive(_ apdu: [UInt8]) async throws -> [UInt8] {
        guard let built = NFCISO7816APDU(data: Data(apdu)) else { throw TagTransportError.malformed }
        nonisolated(unsafe) let tag = tag
        nonisolated(unsafe) let command = built
        return try await withCheckedThrowingContinuation { continuation in
            let done: @Sendable (Data, UInt8, UInt8, Error?) -> Void = { data, sw1, sw2, error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume(returning: [UInt8](data) + [sw1, sw2]) }
            }
            switch tag {
            case .iso7816(let tag): tag.sendCommand(apdu: command, completionHandler: done)
            case .miFare(let tag) where tag.mifareFamily == .desfire: tag.sendMiFareISO7816Command(command, completionHandler: done)
            default: continuation.resume(throwing: TagTransportError.unsupported)
            }
        }
    }
}
