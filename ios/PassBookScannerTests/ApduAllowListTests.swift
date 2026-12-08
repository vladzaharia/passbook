import XCTest
@testable import PassBookScanner

/// Every vector in `test/vectors/reader-allow-list.json`, the file the TypeScript and Java matchers answer too.
final class ApduAllowListTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/reader-allow-list.json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func list(_ key: String) throws -> [[String: Any]] {
        try XCTUnwrap(vectors()[key] as? [[String: Any]])
    }

    func testApduVectorsAllowedAndRefused() throws {
        let cases = try list("apdu")
        XCTAssertGreaterThan(cases.count, 400)
        var allowed = 0, refused = 0
        for c in cases {
            let intent = try XCTUnwrap(ReaderIntent(rawValue: c["intent"] as! String))
            var options = ApduAllowList.Options()
            options.passThrough = c["passThrough"] as? Bool ?? true
            options.chip = (c["chip"] as? String).flatMap(Type2Chip.init(rawValue:)) ?? .unknown
            options.ccSize = c["ccSize"] as? Int
            options.lock = try lockLevel(c["lock"])
            options.versionPending = c["versionPending"] as? Bool ?? false
            let want = c["allowed"] as! Bool
            XCTAssertEqual(ApduAllowList.isAllowed(c["apdu"] as! String, intent: intent, options: options), want, "\(c)")
            if want { allowed += 1 } else { refused += 1 }
        }
        XCTAssertGreaterThan(allowed, 0)
        XCTAssertGreaterThan(refused, 0)
    }

    func testType2FrameVectors() throws {
        for c in try list("frames") {
            let chip = try XCTUnwrap(Type2Chip(rawValue: c["chip"] as! String))
            XCTAssertEqual(ApduAllowList.isType2FrameAllowed(c["frame"] as! String, chip: chip, lock: try lockLevel(c["lock"])),
                           c["allowed"] as? Bool, "\(c)")
        }
    }

    /// A missing level is `none`; a mistyped one fails instead of diverging from the TypeScript runner.
    private func lockLevel(_ raw: Any?) throws -> TagLock {
        guard let raw else { return .none }
        return try XCTUnwrap(TagLock(rawValue: raw as? String ?? ""), "unknown lock \(raw)")
    }

    func testEffectiveLockVectors() throws {
        let rows = try XCTUnwrap(vectors()["effective"] as? [[Any]])
        XCTAssertEqual(rows.count, 6)
        for r in rows {
            XCTAssertEqual(TagLock.effective(pageLock: r[0] as! Bool, verdict: try lockLevel(r[1])), try lockLevel(r[2]), "\(r)")
        }
    }

    func testChipFromVersionVectors() throws {
        for pair in try XCTUnwrap(vectors()["chips"] as? [[String]]) {
            XCTAssertEqual(Type2Chip.fromVersion(pair[0]).rawValue, pair[1], pair[0])
        }
    }

    func testType4SequencesObserveTheGateAfterEachAllowedStep() throws {
        for seq in try list("type4") {
            var gate = Type4Gate()
            for (index, step) in (seq["steps"] as! [[String: Any]]).enumerated() {
                if let probe = step["probe"] as? String { gate = Type4.probe(gate, resp: probe); continue }
                var options = ApduAllowList.Options()
                options.type4 = gate
                let apdu = step["apdu"] as! String
                let got = ApduAllowList.isAllowed(apdu, intent: .write, options: options)
                XCTAssertEqual(got, step["allowed"] as? Bool, "\(seq["name"] ?? "") step \(index + 1)")
                if got { gate = Type4.observe(gate, apdu: apdu, resp: step["resp"] as! String) }
            }
        }
    }

    /// `versionPending` follows the GetVersion answers: true after an allowed `9060` or `90AF` answered ending `91AF`, else false.
    func testVersionSeqVectors() throws {
        let seqs = try list("versionSeq")
        XCTAssertFalse(seqs.isEmpty)
        for seq in seqs {
            var pending = false
            for (index, step) in (seq["steps"] as! [[String: Any]]).enumerated() {
                var options = ApduAllowList.Options()
                options.versionPending = pending
                let apdu = step["apdu"] as! String, resp = step["resp"] as! String
                let got = ApduAllowList.isAllowed(apdu, intent: .read, options: options)
                XCTAssertEqual(got, step["allowed"] as? Bool, "\(seq["name"] ?? "") step \(index + 1)")
                pending = got && ["9060000000", "90AF000000"].contains(apdu.uppercased()) && resp.uppercased().hasSuffix("91AF")
            }
        }
    }

    func testNinetyOneSeventyOneIsNeverAllowedUnderRead() {
        for pending in [false, true] {
            var options = ApduAllowList.Options()
            options.versionPending = pending
            XCTAssertFalse(ApduAllowList.isAllowed("9071000002000000", intent: .read, options: options))
        }
    }

    func testTagProbeSecureRuleMatchesTheVectors() {
        let version = Data([0x04, 0x04, 0x02, 0x30, 0x00, 0x11, 0x05])
        XCTAssertTrue(TagProbe.isSecure(error: false, response: version, sw1: 0x91, sw2: 0xAF))
        XCTAssertTrue(TagProbe.isSecure(error: false, response: Data([0x04, 0x01, 0x01, 0x33]), sw1: 0x91, sw2: 0xAF))
        XCTAssertTrue(TagProbe.isSecure(error: true, response: Data(), sw1: 0, sw2: 0))
        XCTAssertFalse(TagProbe.isSecure(error: false, response: Data(), sw1: 0x6D, sw2: 0x00))
        XCTAssertFalse(TagProbe.isSecure(error: false, response: Data([0x02, 0x01, 0x01, 0x00, 0x00, 0x00, 0x05]), sw1: 0x91, sw2: 0xAF))
        // SW1 91 on anything but a full 7-byte version frame plus 91AF stays secure.
        XCTAssertTrue(TagProbe.isSecure(error: false, response: Data([0x02, 0x01, 0x01, 0x00]), sw1: 0x91, sw2: 0xAF))
        XCTAssertTrue(TagProbe.isSecure(error: false, response: Data([0x00]), sw1: 0x91, sw2: 0xCA))
    }

    func testIdVectorsKeepTheCanonicalOrder() throws {
        for row in try XCTUnwrap(vectors()["uids"] as? [[String]]) {
            let (tech, order, uid, canonical) = (row[0], row[1], row[2], row[3])
            guard tech == "v" else { continue }
            let raw = Data(try XCTUnwrap(ApduAllowList.bytes(uid)))
            let manufacturer = try XCTUnwrap(ApduAllowList.bytes(canonical))[1]
            let declared: TagRecordParser.ByteOrder = order == "lsb" ? .lsb : .msb
            // Converted as `canonicalTagUid(uid, 'v', order)` does: reverse only when the source is LSB-first.
            XCTAssertEqual(TagRecordParser.iso15693Uid(raw, manufacturer: manufacturer, order: declared).map(TagRecordParser.hex),
                           canonical, "\(order) \(uid)")
            // Read in the other order, the same bytes never come out as this canonical id.
            let other: TagRecordParser.ByteOrder = declared == .lsb ? .msb : .lsb
            if Data(raw.reversed()) != raw {
                XCTAssertNotEqual(TagRecordParser.iso15693Uid(raw, manufacturer: manufacturer, order: other).map(TagRecordParser.hex),
                                  canonical, "\(order) \(uid)")
            }
        }
    }

    func testBytesRejectBadHex() {
        XCTAssertNil(ApduAllowList.bytes(""))
        XCTAssertNil(ApduAllowList.bytes("abc"))
        XCTAssertNil(ApduAllowList.bytes("zz"))
        XCTAssertNil(ApduAllowList.bytes(String(repeating: "00", count: 261)))
        XCTAssertEqual(ApduAllowList.bytes("00a4"), [0x00, 0xA4])
    }

    func testScannerSessionCannotRunAProgramCommandOnAReadIntent() {
        XCTAssertFalse(ApduAllowList.isAllowed("9071000000", intent: .read))
        XCTAssertFalse(ApduAllowList.isAllowed("9071000000", intent: .write))
        XCTAssertTrue(ApduAllowList.isAllowed("9071000000", intent: .program))
    }

    func testBlankUnboundProgramAdmitsOnlyPartOneContinuationAndKeylessReads() {
        var options = ApduAllowList.Options()
        options.blankUnbound = true
        for hex in ["9071000002000000", "90AF000000", "9060000000", "9064000000", "90F5000000", "903C0000010000"] {
            XCTAssertTrue(ApduAllowList.isAllowed(hex, intent: .program, options: options), hex)
        }
        for hex in ["908D0000010000", "905F0000010000", "90C40000010000"] {
            XCTAssertFalse(ApduAllowList.isAllowed(hex, intent: .program, options: options), hex)
            XCTAssertTrue(ApduAllowList.isAllowed(hex, intent: .program), "bound or other holds behave as before: " + hex)
        }
    }

    func testIsoWritesStayOnTheWriteIntent() {
        var options = ApduAllowList.Options()
        options.type4 = Type4Gate()
        XCTAssertFalse(ApduAllowList.isAllowed("00D600000100", intent: .program, options: options))
        XCTAssertFalse(ApduAllowList.isAllowed("FFD600040401020304", intent: .program, options: options))
    }
}
