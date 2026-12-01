@preconcurrency import CoreNFC
import Foundation

/// What a connected tag says about itself, as a widened `TagRead`: ID (ISO 15693 and FeliCa included), tech,
/// NFC Forum type, chip, NDEF state and the first Text or URI record. Shared by the desk read and the tag session.
enum TagProbe {
    struct Basics {
        let identifier: Data
        let tech: String
        let type: String?
        let ndef: NFCNDEFTag
    }

    static func basics(_ tag: NFCTag) -> Basics? {
        switch tag {
        case .miFare(let tag):
            let desfire = tag.mifareFamily == .desfire
            let type2 = tag.mifareFamily == .ultralight
            return Basics(identifier: tag.identifier, tech: desfire ? "isodep" : "a", type: desfire ? "type4" : type2 ? "type2" : nil, ndef: tag)
        case .iso7816(let tag):
            return Basics(identifier: tag.identifier, tech: "isodep", type: "type4", ndef: tag)
        case .iso15693(let tag):
            // An ID that cannot be put in bridge order stays as read; `identity` then gives it no UID.
            let id = TagRecordParser.iso15693Uid(tag.identifier, manufacturer: UInt8(truncatingIfNeeded: tag.icManufacturerCode)) ?? tag.identifier
            return Basics(identifier: id, tech: "v", type: "type5", ndef: tag)
        case .feliCa(let tag):
            return Basics(identifier: tag.currentIDm, tech: "f", type: "type3", ndef: tag)
        @unknown default:
            return nil
        }
    }

    /// Call after `connect`. Answers nil when the tag has neither an ID the contract takes nor an NDEF record.
    static func describe(_ tag: NFCTag, _ done: @escaping @Sendable (TagReadResult?) -> Void) {
        guard let basics = basics(tag) else { done(nil); return }
        nonisolated(unsafe) let probed = basics
        chip(of: tag) { chip in
            nonisolated(unsafe) let ndefTag = probed.ndef
            ndefTag.queryNDEFStatus { status, capacity, error in
                let queried = error == nil && status != .notSupported
                guard queried else { done(assemble(probed, chip: chip, status: nil, capacity: nil, record: nil)); return }
                ndefTag.readNDEF { message, error in
                    let record = error == nil ? message?.records.lazy.compactMap {
                        TagRecordParser.record(wellKnown: $0.typeNameFormat == .nfcWellKnown, type: $0.type, payload: $0.payload, maxBytes: TagRecordParser.maxTagNDEFBytes)
                    }.first : nil
                    done(assemble(probed, chip: chip, status: status, capacity: capacity, record: record))
                }
            }
        }
    }

    private static func assemble(_ basics: Basics, chip: String?, status: NFCNDEFStatus?, capacity: Int?, record: TagRecordParser.Record?) -> TagReadResult? {
        let id = TagRecordParser.identity(basics.identifier, tech: basics.tech)
        guard id.uid != nil || record != nil else { return nil }
        var result = TagReadResult(uid: id.uid, uidRandom: id.uidRandom, tech: id.tech, ndef: record)
        result.type = basics.type
        result.chip = chip
        if let status {
            result.ndefWritable = status == .readWrite
            result.locked = status == .readOnly
            result.capacity = capacity.map { min(max($0, 0), 65_535) }
        }
        return result
    }

    /// Type 2 chips answer `GET_VERSION` (`60`, a read-list command); the chip name comes from that answer only.
    private static func chip(of tag: NFCTag, _ done: @escaping @Sendable (String?) -> Void) {
        guard case .miFare(let miFare) = tag, miFare.mifareFamily == .ultralight else { done(nil); return }
        nonisolated(unsafe) let ultralight = miFare
        ultralight.sendMiFareCommand(commandPacket: Data([0x60])) { response, error in
            guard error == nil, response.count == 8 else { done(nil); return }
            let chip = Type2Chip.fromVersion(TagRecordParser.hex(response))
            done(chip == .unknown ? nil : chip.rawValue)
        }
    }
}
