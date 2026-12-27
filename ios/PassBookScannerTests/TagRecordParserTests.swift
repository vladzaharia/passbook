import CoreNFC
import XCTest
@testable import PassBookScanner

final class TagRecordParserTests: XCTestCase {
    func testType2CaptureUsesSharedNdefMessages() async throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/tag-record-read.json"))
        let vectors = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [[String: String]])
        var checked = 0
        for vector in vectors where vector["location"] == "type2" {
            let name = try XCTUnwrap(vector["name"])
            let bytes = try XCTUnwrap(ApduAllowList.bytes(try XCTUnwrap(vector["hex"])))
            let state = try XCTUnwrap(vector["state"])
            let capture = TagRecordParser.captureType2(bytes)
            XCTAssertEqual(capture.state, state, name)
            let memory = [UInt8](repeating: 0, count: 12) + [0xe1, 0x10, 0x3e, 0, 3, UInt8(bytes.count)] + bytes + [UInt8](repeating: 0, count: 512)
            let page: (UInt8) -> [UInt8] = { page in
                let offset = Int(page) * 4
                return Array(memory[offset..<(offset + 16)])
            }
            if name == "record 1" {
                do {
                    _ = try await Type2Pages.read { index in
                        if index >= 16 { throw Type2Pages.Failure.incomplete }
                        return page(index)
                    }
                    XCTFail("The tag left before the record was complete.")
                } catch Type2Pages.Failure.incomplete {}
            }
            let read = try await Type2Pages.read(page)
            XCTAssertEqual(read, bytes, name)
            if let payload = vector["payload"] {
                XCTAssertEqual(capture.bytes, Data(try XCTUnwrap(ApduAllowList.bytes(payload))).base64EncodedString()
                    .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
                    .replacingOccurrences(of: "=", with: ""), name)
            } else {
                XCTAssertNil(capture.bytes, name)
            }
            checked += 1
        }
        XCTAssertGreaterThanOrEqual(checked, 12)
    }

    private func text(_ payload: [UInt8], max: Int = 1024) -> TagRecordParser.Record? {
        TagRecordParser.record(wellKnown: true, type: Data([0x54]), payload: Data(payload), maxBytes: max)
    }
    private func uri(_ payload: [UInt8], max: Int = 1024) -> TagRecordParser.Record? {
        TagRecordParser.record(wellKnown: true, type: Data([0x55]), payload: Data(payload), maxBytes: max)
    }

    func testHexIsUppercasePadded() {
        XCTAssertEqual(TagRecordParser.hex(Data([0x04, 0xA1, 0x0F, 0xFF])), "04A10FFF")
        XCTAssertEqual(TagRecordParser.hex(Data()), "")
    }

    func testUidLengths() {
        XCTAssertEqual(TagRecordParser.uidHex(Data([1, 2, 3, 4])), "01020304")
        XCTAssertNotNil(TagRecordParser.uidHex(Data(repeating: 1, count: 7)))
        XCTAssertNotNil(TagRecordParser.uidHex(Data(repeating: 1, count: 10)))
        XCTAssertNotNil(TagRecordParser.uidHex(Data(repeating: 1, count: 8)))
        XCTAssertNil(TagRecordParser.uidHex(Data(repeating: 1, count: 9)))
        XCTAssertNil(TagRecordParser.uidHex(Data()))
    }

    func testRandomUid() {
        XCTAssertTrue(TagRecordParser.isRandomUID(Data([0x08, 1, 2, 3])))
        XCTAssertFalse(TagRecordParser.isRandomUID(Data([0x04, 1, 2, 3])))
        XCTAssertFalse(TagRecordParser.isRandomUID(Data([0x08, 1, 2, 3, 4, 5, 6])))
    }

    func testTextRecordSkipsLanguageCode() {
        XCTAssertEqual(text([0x02, 0x65, 0x6E, 0x68, 0x69]), .init(type: "T", value: "hi"))
    }

    func testUriRecordExpandsPrefix() {
        XCTAssertEqual(uri([0x04] + Array("example.com/t".utf8)), .init(type: "U", value: "https://example.com/t"))
        XCTAssertEqual(uri([0x00] + Array("urn:x".utf8)), .init(type: "U", value: "urn:x"))
    }

    func testRejectsUnknownPrefixEmptyAndControlCharacters() {
        XCTAssertNil(uri([0x24, 0x61]))
        XCTAssertNil(uri([0x04]))
        XCTAssertNil(text([0x02, 0x65, 0x6E]))
        XCTAssertNil(text([0x02, 0x65, 0x6E, 0x61, 0x0A]))
        XCTAssertNil(text([0x02, 0x65, 0x6E, 0x61, 0xE2, 0x80, 0xA8]))
        XCTAssertNil(text([0x02, 0x65, 0x6E, 0x61, 0xE2, 0x80, 0xA9]))
    }

    func testRejectsOtherTypesAndFormats() {
        XCTAssertNil(TagRecordParser.record(wellKnown: true, type: Data([0x53, 0x70]), payload: Data([0, 1]), maxBytes: 1024))
        XCTAssertNil(TagRecordParser.record(wellKnown: false, type: Data([0x54]), payload: Data([0, 0x61]), maxBytes: 1024))
    }

    func testRespectsByteLimit() {
        let payload: [UInt8] = [0x00] + Array(repeating: 0x61, count: 1024)
        XCTAssertNotNil(text(payload))
        XCTAssertNil(text(payload + [0x61]))
        XCTAssertNotNil(text(payload + [0x61], max: 2048))
    }

    func testUriSuffixIsUTF8() {
        XCTAssertEqual(uri([0x04] + Array("example.com/caf\u{E9}".utf8)), .init(type: "U", value: "https://example.com/caf\u{E9}"))
    }

    func testUTF16TextHonoursTheStatusBit() {
        let be: [UInt8] = [0x82, 0x65, 0x6E, 0x00, 0x68, 0x00, 0x69]
        XCTAssertEqual(text(be), .init(type: "T", value: "hi"))
        let le: [UInt8] = [0x82, 0x65, 0x6E, 0xFF, 0xFE, 0x68, 0x00, 0x69, 0x00]
        XCTAssertEqual(text(le), .init(type: "T", value: "hi"))
    }

    func testIdentityKeepsAContractUid() {
        let id = TagRecordParser.identity(Data([0x04, 1, 2, 3, 4, 5, 6]), tech: "a")
        XCTAssertEqual(id.uid, "04010203040506")
        XCTAssertFalse(id.uidRandom)
        XCTAssertEqual(id.tech, "a")
    }

    func testIso15693AndFeliCaIdsAreEightBytes() {
        let v = TagRecordParser.identity(Data([0xE0, 0x04, 1, 2, 3, 4, 5, 6]), tech: "v")
        XCTAssertEqual(v.uid, "E0040102030405" + "06")
        XCTAssertEqual(v.tech, "v")
        let f = TagRecordParser.identity(Data([0x01, 0x02, 3, 4, 5, 6, 7, 8]), tech: "f")
        XCTAssertEqual(f.uid, "0102030405060708")
        XCTAssertFalse(f.uidRandom)
    }

    func testAnIso15693IdNotInBridgeOrderCarriesNoUid() {
        let id = TagRecordParser.identity(Data([0x01, 0x02, 3, 4, 5, 6, 7, 0xE0]), tech: "v")
        XCTAssertNil(id.uid)
        XCTAssertNil(TagRecordParser.identity(Data([0xE0, 1, 2]), tech: "v").uid)
        // `TagProbe` hands over an empty id when the declared order does not check out: no uid, never raw bytes.
        XCTAssertNil(TagRecordParser.identity(Data(), tech: "v").uid)
    }

    func testIdLengthsFollowTheContract() {
        for count in [4, 7, 8, 10] { XCTAssertNotNil(TagRecordParser.uidHex(Data(repeating: 1, count: count))) }
        for count in [0, 3, 5, 6, 9, 11] { XCTAssertNil(TagRecordParser.uidHex(Data(repeating: 1, count: count))) }
    }

    func testIso15693IdentifierIsDeclaredMsbFirst() {
        XCTAssertEqual(TagRecordParser.iso15693IdentifierOrder, .msb)
    }

    func testIso15693OrderIsDeclaredNeverGuessed() {
        let msb = Data([0xE0, 0x04, 0x01, 0x00, 0xA1, 0xB2, 0xC3, 0xD4])
        XCTAssertEqual(TagRecordParser.iso15693Uid(msb, manufacturer: 0x04), msb)
        XCTAssertEqual(TagRecordParser.iso15693Uid(msb, manufacturer: 0x04, order: .msb), msb)
        XCTAssertEqual(TagRecordParser.iso15693Uid(Data(msb.reversed()), manufacturer: 0x04, order: .lsb), msb)
        // The other order is refused, not reversed to fit.
        XCTAssertNil(TagRecordParser.iso15693Uid(Data(msb.reversed()), manufacturer: 0x04))
        XCTAssertNil(TagRecordParser.iso15693Uid(msb, manufacturer: 0x04, order: .lsb))
        XCTAssertNil(TagRecordParser.iso15693Uid(msb, manufacturer: 0x07))
        XCTAssertNil(TagRecordParser.iso15693Uid(Data([0xE0, 0x04, 1]), manufacturer: 0x04))
    }

    func testWidenedReadCarriesTypeChipAndNdefState() {
        var read = TagReadResult(uid: "E0040100A1B2C3D4", uidRandom: false, tech: "v", ndef: .init(type: "U", value: "https://x.test"))
        read.type = "type5"
        read.chip = "ntag216"
        read.ndefWritable = true
        read.capacity = 888
        read.locked = false
        let wire = read.wire
        XCTAssertEqual(wire["source"] as? String, "native")
        XCTAssertEqual(wire["uid"] as? String, "E0040100A1B2C3D4")
        XCTAssertEqual(wire["type"] as? String, "type5")
        XCTAssertEqual(wire["chip"] as? String, "ntag216")
        XCTAssertEqual(wire["ndefWritable"] as? Bool, true)
        XCTAssertEqual(wire["capacity"] as? Int, 888)
        XCTAssertEqual(wire["locked"] as? Bool, false)
        XCTAssertEqual((wire["ndef"] as? [String: String])?["type"], "U")
    }

    func testReadWithoutAnIdOmitsTheKey() {
        let wire = TagReadResult(uid: nil, uidRandom: false, tech: "unknown", ndef: nil).wire
        XCTAssertNil(wire["uid"])
        XCTAssertEqual(wire["tech"] as? String, "unknown")
    }

    func testNFCReaderCapsRecordAt1024Bytes() {
        func payload(_ n: Int) -> NFCNDEFPayload {
            NFCNDEFPayload(format: .nfcWellKnown, type: Data([0x54]), identifier: Data(),
                           payload: Data([0x02, 0x65, 0x6E] + [UInt8](repeating: 0x61, count: n)))
        }
        XCTAssertNotNil(NFCReader.decode(payload(1024)))
        XCTAssertNil(NFCReader.decode(payload(1025)))
    }
}
