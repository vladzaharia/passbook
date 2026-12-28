import Foundation

/// Pure helpers for tag reads. No CoreNFC types, so the unit tests need no device.
enum TagRecordParser {
    struct Record: Equatable, Sendable {
        let type: String
        let value: String
    }

    struct Capture: Equatable, Sendable {
        let state: String
        var bytes: String? = nil
    }

    static func captureType2(_ message: [UInt8]) -> Capture {
        guard let first = message.first else { return Capture(state: "absent") }
        guard first & 0x80 != 0, first & 0x20 == 0 else { return Capture(state: "malformed") }
        if first != 0x91 && first != 0xd1 {
            return Capture(state: first & 0x40 != 0 && first & 7 != 5 ? "absent" : "unsupported")
        }
        let truncated = Capture(state: "truncated")
        guard message.count >= 4 else { return truncated }
        let end = 3 + Int(message[1]) + Int(message[2])
        guard end <= message.count else { return truncated }
        if first == 0xd1 { return Capture(state: end == message.count ? "absent" : "malformed") }
        let unsupported = Capture(state: "unsupported")
        guard message[1] == 1, message[3] == 0x55, message[2] > 0 else { return unsupported }
        guard message.count >= end + 3 else { return truncated }
        let duplicate = Capture(state: "duplicate")
        if message[end] == 0x15 { return duplicate }
        guard message[end] == 0x55, message[end + 1] == 0 else { return unsupported }
        let start = end + 3
        let size = start + Int(message[end + 2])
        guard message.count >= size else { return truncated }
        guard message.count == size else { return duplicate }
        return compact(Data(message[start...]))
    }

    private static func compact(_ payload: Data) -> Capture {
        let bytes = [UInt8](payload)
        guard let version = bytes.first else { return Capture(state: "truncated") }
        guard version == 0x11 else { return Capture(state: "unsupported") }
        let malformed = Capture(state: "malformed")
        guard bytes.count >= 88 else { return malformed }
        let count = Int(bytes[2]) + 1
        guard count <= 8, bytes.count == 81 + count * 7 else { return malformed }
        var aliases = Set<Int>()
        var previous = -1
        for i in 0..<count {
            let at = 17 + i * 7
            let catalog = Int(bytes[at])
            let product = Int(bytes[at + 1]) << 8 | Int(bytes[at + 2])
            let unit = Int(bytes[at + 3]) << 8 | Int(bytes[at + 4])
            let duration = Int(bytes[at + 6])
            let position = (catalog << 32) | (product << 16) | unit
            guard duration > 0, Int(bytes[at + 5]) + duration <= Int(bytes[6]),
                  position > previous, aliases.insert((catalog << 16) | unit).inserted else { return malformed }
            previous = position
        }
        let encoded = payload.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return Capture(state: "present", bytes: encoded)
    }

    static let maxTagNDEFBytes = 1024
    private static let uriPrefixes = ["", "http://www.", "https://www.", "http://", "https://", "tel:", "mailto:"]

    static func hex(_ data: Data) -> String {
        data.map { String(format: "%02X", $0) }.joined()
    }

    /// The contract accepts 4, 7, 8 and 10 byte IDs. 8 bytes is an ISO 15693 UID or a FeliCa IDm.
    static func uidHex(_ uid: Data) -> String? {
        [4, 7, 8, 10].contains(uid.count) ? hex(uid) : nil
    }

    enum ByteOrder { case msb, lsb }

    /// The order of Core NFC's `NFCISO15693Tag.identifier`: MSB-first (`E0` first) per Apple's documentation,
    /// pending a device check. The one place to change if the device says LSB.
    static let iso15693IdentifierOrder = ByteOrder.msb

    /// The bridge carries ISO 15693 UIDs MSB-first (`canonicalTagUid`): reverse when the source is LSB-first,
    /// then require `E0` first and the IC manufacturer code second. Anything else gets no UID, never raw bytes.
    static func iso15693Uid(_ identifier: Data, manufacturer: UInt8, order: ByteOrder = iso15693IdentifierOrder) -> Data? {
        guard identifier.count == 8 else { return nil }
        let bytes = [UInt8](order == .lsb ? Data(identifier.reversed()) : identifier)
        return bytes[0] == 0xE0 && bytes[1] == manufacturer ? Data(bytes) : nil
    }

    /// ID, random flag and tech. A tag `v` ID must be in bridge order (`E0...`), else it carries none.
    static func identity(_ id: Data, tech: String) -> (uid: String?, uidRandom: Bool, tech: String) {
        let valid = tech != "v" || (id.count == 8 && id.first == 0xE0)
        return (valid ? uidHex(id) : nil, isRandomUID(id), tech)
    }

    /// A 4 byte UID starting 0x08 is a random ID; the server refuses it.
    static func isRandomUID(_ uid: Data) -> Bool {
        uid.count == 4 && uid.first == 0x08
    }

    /// The first well-known Text (`T`) or URI (`U`) record, or nil.
    static func record(wellKnown: Bool, type: Data, payload: Data, maxBytes: Int) -> Record? {
        guard wellKnown, payload.count > 1 else { return nil }
        let kind: String
        let value: Data
        if type == Data([0x54]) {
            let status = payload[payload.startIndex]
            let languageLength = Int(status & 0x3f)
            guard payload.count > 1 + languageLength else { return nil }
            kind = "T"
            let body = payload.subdata(in: (payload.startIndex + 1 + languageLength)..<payload.endIndex)
            // Bit 7 marks UTF-16, big endian unless a byte order mark says otherwise.
            if status & 0x80 != 0 {
                let hasBOM = body.starts(with: [0xFF, 0xFE]) || body.starts(with: [0xFE, 0xFF])
                guard let text = String(data: body, encoding: hasBOM ? .utf16 : .utf16BigEndian),
                      let utf8 = text.data(using: .utf8) else { return nil }
                value = utf8
            } else {
                value = body
            }
        } else if type == Data([0x55]) {
            let prefix = Int(payload[payload.startIndex])
            guard prefix < uriPrefixes.count else { return nil }
            guard let suffix = String(data: payload.dropFirst(), encoding: .utf8),
                  let data = (uriPrefixes[prefix] + suffix).data(using: .utf8) else { return nil }
            kind = "U"
            value = data
        } else { return nil }
        guard let text = String(data: value, encoding: .utf8), !text.isEmpty,
              text.utf8.count <= maxBytes,
              !text.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) || $0.value == 0x2028 || $0.value == 0x2029 }) else { return nil }
        return Record(type: kind, value: text)
    }
}
