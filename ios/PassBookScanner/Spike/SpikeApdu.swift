import Foundation

/// NR-S1 spike: the APDUs the probes send. Reads only: no authentication, no key or write commands.
enum SpikeApdu {
    static let getUid = Data([0xFF, 0xCA, 0x00, 0x00, 0x00])
    static let type2Pages0to15 = Data([0xFF, 0xB0, 0x00, 0x00, 0x10])
    static let type2PassThroughRead = Data([0xFF, 0x00, 0x00, 0x00, 0x04, 0xD4, 0x42, 0x30, 0x00])
    static let selectNdefApp = Data([0x00, 0xA4, 0x04, 0x00, 0x07, 0xD2, 0x76, 0x00, 0x00, 0x85, 0x01, 0x01, 0x00])
    static let selectCcFile = Data([0x00, 0xA4, 0x00, 0x0C, 0x02, 0xE1, 0x03])
    static let readCc = Data([0x00, 0xB0, 0x00, 0x00, 0x0F])
    /// The NDEF file of a type 4 tag and of NTAG 424 DNA is E104.
    static let selectNdefFile = Data([0x00, 0xA4, 0x00, 0x0C, 0x02, 0xE1, 0x04])
    static let readNdefLength = Data([0x00, 0xB0, 0x00, 0x00, 0x02])

    static func readBinary(offset: Int, length: Int) -> Data {
        Data([0x00, 0xB0, UInt8((offset >> 8) & 0x7F), UInt8(offset & 0xFF), UInt8(length)])
    }

    /// Status word of a response, or nil when shorter than two bytes.
    static func statusWord(_ response: Data) -> UInt16? {
        guard response.count >= 2 else { return nil }
        let b = [UInt8](response)
        return UInt16(b[b.count - 2]) << 8 | UInt16(b[b.count - 1])
    }

    static func isSuccess(_ response: Data) -> Bool { statusWord(response) == 0x9000 }

    static func payload(_ response: Data) -> Data { response.count >= 2 ? response.dropLast(2) : Data() }

    /// The first URI record of a short-record NDEF message (the NTAG 424 SUN URL), or nil.
    static func ndefUri(_ message: Data) -> String? {
        let b = [UInt8](message)
        var i = 0
        while i + 3 <= b.count {
            let header = b[i]
            let short = header & 0x10 != 0
            let hasId = header & 0x08 != 0
            let typeLen = Int(b[i + 1])
            var cursor = i + 2
            var payloadLen = 0
            if short {
                guard cursor < b.count else { return nil }
                payloadLen = Int(b[cursor]); cursor += 1
            } else {
                guard cursor + 4 <= b.count else { return nil }
                payloadLen = b[cursor..<(cursor + 4)].reduce(0) { $0 << 8 | Int($1) }; cursor += 4
            }
            var idLen = 0
            if hasId { guard cursor < b.count else { return nil }; idLen = Int(b[cursor]); cursor += 1 }
            guard cursor + typeLen + idLen + payloadLen <= b.count else { return nil }
            let type = b[cursor..<(cursor + typeLen)]
            let start = cursor + typeLen + idLen
            if type.elementsEqual([0x55]), payloadLen >= 1 {
                let prefix = Self.uriPrefixes[Int(b[start])] ?? ""
                let rest = String(decoding: b[(start + 1)..<(start + payloadLen)], as: UTF8.self)
                return prefix + rest
            }
            i = start + payloadLen
            if header & 0x40 != 0 { break }
        }
        return nil
    }

    static let uriPrefixes: [Int: String] = [
        0: "", 1: "http://www.", 2: "https://www.", 3: "http://", 4: "https://", 5: "tel:", 6: "mailto:",
    ]

    /// `Sw` plus meaning, for the log.
    static func describe(_ response: Data) -> String {
        guard let sw = statusWord(response) else { return "short response (\(response.count) bytes)" }
        return String(format: "SW=%04X", sw) + " data=\(response.count - 2)B"
    }
}
