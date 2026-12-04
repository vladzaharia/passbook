@preconcurrency import CoreNFC
import Foundation

/// The Core NFC side of `tagCommand` and `tagWrite` on the held tag. Thin: the rules are in
/// `TagSessionMachine+Write.swift` and `NdefWrite`.
extension CoreNFCHeldTag {
    func sendType2(_ frame: [UInt8]) async throws -> [UInt8] {
        guard case .miFare(let miFare) = tag, miFare.mifareFamily == .ultralight else { throw TagTransportError.unsupported }
        nonisolated(unsafe) let miFare = miFare
        return try await withCheckedThrowingContinuation { continuation in
            miFare.sendMiFareCommand(commandPacket: Data(frame)) { response, error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume(returning: [UInt8](response)) }
            }
        }
    }

    private var ndefTag: NFCNDEFTag? { TagProbe.basics(tag)?.ndef }

    func ndefInfo() async throws -> NdefInfo {
        guard let ndef = ndefTag else { throw TagWriteError.unsupported }
        nonisolated(unsafe) let target = ndef
        return try await withCheckedThrowingContinuation { continuation in
            target.queryNDEFStatus { status, capacity, error in
                if let error { continuation.resume(throwing: Self.mapped(error)); return }
                let state: NdefInfo.State = status == .readWrite ? .readWrite : status == .readOnly ? .readOnly : .notSupported
                continuation.resume(returning: NdefInfo(state: state, capacity: capacity))
            }
        }
    }

    func writeNDEF(_ records: [NdefRecordBytes]) async throws {
        guard let ndef = ndefTag else { throw TagWriteError.unsupported }
        let payloads = records.map {
            NFCNDEFPayload(format: $0.tnf == 0x01 ? .nfcWellKnown : .unknown, type: Data($0.type), identifier: Data(), payload: Data($0.payload))
        }
        nonisolated(unsafe) let target = ndef
        nonisolated(unsafe) let message = NFCNDEFMessage(records: payloads)
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            target.writeNDEF(message) { error in
                if let error { continuation.resume(throwing: Self.mapped(error)) } else { continuation.resume() }
            }
        }
    }

    func writeLock() async throws {
        guard let ndef = ndefTag else { throw TagWriteError.unsupported }
        nonisolated(unsafe) let target = ndef
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            target.writeLock { error in
                if let error { continuation.resume(throwing: Self.mapped(error)) } else { continuation.resume() }
            }
        }
    }

    func readBack() async throws -> TagReadResult? {
        nonisolated(unsafe) let held = tag
        return await withCheckedContinuation { continuation in
            TagProbe.describe(held) { continuation.resume(returning: $0) }
        }
    }

    private static func mapped(_ error: Error) -> TagWriteError {
        switch (error as? NFCReaderError)?.code {
        case .ndefReaderSessionErrorTagNotWritable: .readOnly
        case .ndefReaderSessionErrorTagSizeTooSmall: .tooSmall
        case .ndefReaderSessionErrorTagUpdateFailure, .ndefReaderSessionErrorZeroLengthMessage: .unsupported
        default: .lost
        }
    }
}
