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
            // An ID that cannot be put in bridge order goes out with no UID, never as raw bytes.
            let id = TagRecordParser.iso15693Uid(tag.identifier, manufacturer: UInt8(truncatingIfNeeded: tag.icManufacturerCode)) ?? Data()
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
                guard error == nil, status != .notSupported else {
                    done(assemble(probed, chip: chip, status: nil, capacity: nil, record: nil, incomplete: error != nil))
                    return
                }
                if let miFare = ndefTag as? NFCMiFareTag, probed.type == "type2" {
                    nonisolated(unsafe) let reader = miFare
                    Task {
                        do {
                            let bytes = try await Type2Pages.read { page in
                                let response = try await reader.sendMiFareCommand(commandPacket: Data([0x30, page]))
                                return [UInt8](response)
                            }
                            let result = type2Result(probed, chip: chip, status: status, capacity: capacity, bytes: bytes)
                            done(result)
                        } catch {
                            done(assemble(probed, chip: chip, status: status, capacity: capacity, record: nil, incomplete: true))
                        }
                    }
                    return
                }
                ndefTag.readNDEF { message, error in
                    let empty = (error as? NFCReaderError)?.code == .ndefReaderSessionErrorZeroLengthMessage
                    let records = error == nil ? message?.records : nil
                    let first = records?.first
                    let record = first.flatMap {
                        TagRecordParser.record(wellKnown: $0.typeNameFormat == .nfcWellKnown, type: $0.type, payload: $0.payload, maxBytes: TagRecordParser.maxTagNDEFBytes)
                    }
                    let incomplete = !empty && (records == nil || (first != nil && record == nil))
                    done(assemble(probed, chip: chip, status: status, capacity: capacity, record: record, incomplete: incomplete))
                }
            }
        }
    }

    private static func type2Result(_ basics: Basics, chip: String?, status: NFCNDEFStatus, capacity: Int, bytes: [UInt8]) -> TagReadResult? {
        let first = NFCNDEFMessage(data: Data(bytes))?.records.first
        let record = first.flatMap {
            TagRecordParser.record(wellKnown: $0.typeNameFormat == .nfcWellKnown, type: $0.type, payload: $0.payload, maxBytes: TagRecordParser.maxTagNDEFBytes)
        }
        var result = assemble(basics, chip: chip, status: status, capacity: capacity, record: record, incomplete: !bytes.isEmpty && record == nil)
        let link = record?.type == "U" && record?.value.range(
            of: #"^https://passbook[.]mobile/t/[A-Za-z0-9_-]{22}$"#, options: .regularExpression
        ) != nil
        let capture = TagRecordParser.captureType2(bytes)
        if capture.state != "absent" || link {
            result?.capture = capture.state == "present" && !link ? .init(state: "malformed") : capture
        }
        return result
    }

    private static func assemble(_ basics: Basics, chip: String?, status: NFCNDEFStatus?, capacity: Int?, record: TagRecordParser.Record?, incomplete: Bool) -> TagReadResult? {
        let id = TagRecordParser.identity(basics.identifier, tech: basics.tech)
        guard id.uid != nil || record != nil else { return nil }
        var result = TagReadResult(uid: id.uid, uidRandom: id.uidRandom, tech: id.tech, ndef: record)
        result.incomplete = incomplete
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
    /// A Type 4 tag answers the native `GetVersion` (`90 60 00 00 00`): NTAG 424 DNA is `ntag424`, and any other
    /// NXP (vendor 04) answer, or a failed probe, is `desfire`. Both are Secure tier: a Basic write never touches them.
    private static func chip(of tag: NFCTag, _ done: @escaping @Sendable (String?) -> Void) {
        let getVersion = Data([0x90, 0x60, 0x00, 0x00, 0x00])
        switch tag {
        case .miFare(let miFare) where miFare.mifareFamily == .ultralight:
            nonisolated(unsafe) let ultralight = miFare
            ultralight.sendMiFareCommand(commandPacket: Data([0x60])) { response, error in
                guard error == nil, response.count == 8 else { done(nil); return }
                let chip = Type2Chip.fromVersion(TagRecordParser.hex(response))
                done(chip == .unknown ? nil : chip.rawValue)
            }
        case .miFare(let miFare) where miFare.mifareFamily == .desfire:
            nonisolated(unsafe) let desfire = miFare
            desfire.sendMiFareCommand(commandPacket: getVersion) { response, error in
                done(secureChip(error == nil ? response : Data()))
            }
        case .iso7816(let card):
            guard let apdu = NFCISO7816APDU(data: getVersion) else { done(nil); return }
            nonisolated(unsafe) let iso = card
            iso.sendCommand(apdu: apdu) { response, sw1, sw2, error in
                done(isSecure(error: error != nil, response: response, sw1: sw1, sw2: sw2) ? secureChip(response) : nil)
            }
        default:
            done(nil)
        }
    }

    /// A failed or timed out probe is secure (fail closed), and so is any NXP vendor (04) answer; another answer, such as
    /// `6D00`, is a Type 4 tag outside the DESFire family. Same rule as `Type4.probe`.
    static func isSecure(error: Bool, response: Data, sw1: UInt8, sw2: UInt8) -> Bool {
        error || Type4.probe(Type4Gate(), resp: ApduAllowList.hex([UInt8](response) + [sw1, sw2])).secure
    }

    /// The first `GetVersion` frame: vendor 04 (NXP), hardware type 04 and subtype 02 are NTAG 424 DNA.
    static func secureChip(_ response: Data) -> String {
        let b = [UInt8](response)
        return b.count >= 4 && b[0] == 0x04 && b[1] == 0x04 && b[2] == 0x02 ? "ntag424" : "desfire"
    }
}
