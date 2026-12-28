import Foundation

/// One NDEF record as bytes. Pure, so the size rules are unit-tested without Core NFC.
struct NdefRecordBytes: Equatable, Sendable {
    let tnf: UInt8
    let type: [UInt8]
    let payload: [UInt8]
}

/// What the `tagWrite` op carries, turned into records and checked before the tag is touched.
enum NdefWrite {
    /// A record whose payload is over this is refused, never truncated (same rule as the read side).
    static let maxRecordBytes = 1024
    static let maxRecords = 4
    static let maxValueChars = 1024

    enum Refusal: Error, Equatable { case invalid, tooLarge }

    /// NFC Forum URI abbreviations, code 0x01 upward.
    private static let uriPrefixes = [
        "http://www.", "https://www.", "http://", "https://", "tel:", "mailto:", "ftp://anonymous:anonymous@", "ftp://ftp.",
        "ftps://", "sftp://", "smb://", "nfs://", "ftp://", "dav://", "news:", "telnet://", "imap:", "rtsp://", "urn:", "pop:",
        "sip:", "sips:", "tftp:", "btspp://", "btl2cap://", "btgoep://", "tcpobex://", "irdaobex://", "file://",
        "urn:epc:id:", "urn:epc:tag:", "urn:epc:pat:", "urn:epc:raw:", "urn:epc:", "urn:nfc:",
    ]

    /// `ndef` of the op: 1 to 4 `{type: U|T|B, value}`. Any bad item refuses the whole write.
    static func records(_ items: [[String: Any]]) -> Result<[NdefRecordBytes], Refusal> {
        guard (1...maxRecords).contains(items.count) else { return .failure(.invalid) }
        var out: [NdefRecordBytes] = []
        for item in items {
            guard let type = item["type"] as? String, let value = item["value"] as? String,
                  (1...maxValueChars).contains(value.count) else { return .failure(.invalid) }
            let record: NdefRecordBytes
            switch type {
            case "U": record = uri(value)
            case "T": record = text(value)
            case "B":
                guard let body = base64url(value), (1...137).contains(body.count) else { return .failure(.invalid) }
                record = NdefRecordBytes(tnf: 0x05, type: [], payload: body)
            default: return .failure(.invalid)
            }
            guard record.payload.count <= maxRecordBytes else { return .failure(.tooLarge) }
            out.append(record)
        }
        return .success(out)
    }

    /// Well-known URI record, longest matching prefix abbreviated.
    static func uri(_ value: String) -> NdefRecordBytes {
        var code = 0
        var best = 0
        for (index, prefix) in uriPrefixes.enumerated() where value.hasPrefix(prefix) && prefix.count > best {
            code = index + 1
            best = prefix.count
        }
        return NdefRecordBytes(tnf: 0x01, type: [0x55], payload: [UInt8(code)] + Array(value.dropFirst(best).utf8))
    }

    /// Well-known Text record, UTF-8, language `en`.
    static func text(_ value: String) -> NdefRecordBytes {
        NdefRecordBytes(tnf: 0x01, type: [0x54], payload: [0x02, 0x65, 0x6E] + Array(value.utf8))
    }

    /// Canonical base64url without padding; anything else is nil.
    static func base64url(_ text: String) -> [UInt8]? {
        let valid = text.utf8.allSatisfy { ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x41 && $0 <= 0x5A) || ($0 >= 0x61 && $0 <= 0x7A) || $0 == 0x2D || $0 == 0x5F }
        guard valid, text.utf8.count % 4 != 1 else { return nil }
        var padded = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while padded.count % 4 != 0 { padded += "=" }
        guard let data = Data(base64Encoded: padded) else { return nil }
        let again = data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return again == text ? [UInt8](data) : nil
    }

    /// Bytes of the encoded NDEF message: header, lengths, type and payload of every record.
    static func messageSize(_ records: [NdefRecordBytes]) -> Int {
        records.reduce(0) { $0 + 2 + ($1.payload.count < 256 ? 1 : 4) + $1.type.count + $1.payload.count }
    }
}

/// Read the Type 2 memory window once. Core NFC can normalize malformed NDEF into a URI alone.
enum Type2Pages {
    enum Failure: Error { case incomplete }

    static func read(_ page: (UInt8) async throws -> [UInt8]) async throws -> [UInt8] {
        let cc = try await page(3)
        guard cc.count == 16, cc[0] == 0xe1 else { throw Failure.incomplete }
        let capacity = min(Int(cc[2]) * 8, 1008)
        var bytes = [UInt8]()
        var at = 0
        while at < capacity {
            try Task.checkCancellation()
            while at + 4 > bytes.count {
                guard bytes.count < capacity else { throw Failure.incomplete }
                let block = try await page(UInt8(4 + bytes.count / 4))
                guard block.count == 16 else { throw Failure.incomplete }
                bytes += block
            }
            let tag = bytes[at]
            if tag == 0xfe { return [] }
            if tag == 0 { at += 1; continue }
            let extended = bytes[at + 1] == 0xff
            let length = extended ? Int(bytes[at + 2]) << 8 | Int(bytes[at + 3]) : Int(bytes[at + 1])
            let start = at + (extended ? 4 : 2)
            let end = start + length
            guard end <= capacity else { throw Failure.incomplete }
            if tag != 3 { at = end; continue }
            while bytes.count < end {
                try Task.checkCancellation()
                let block = try await page(UInt8(4 + bytes.count / 4))
                guard block.count == 16 else { throw Failure.incomplete }
                bytes += block
            }
            return Array(bytes[start..<end])
        }
        throw Failure.incomplete
    }
}
