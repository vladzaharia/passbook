import XCTest
@testable import PassBookScanner

final class SpikeTests: XCTestCase {
    func testHexRoundTrip() {
        XCTAssertEqual(SpikeLog.hex(Data([0xFF, 0xCA, 0x00])), "FF CA 00")
        XCTAssertEqual(SpikeLog.bytes(fromHex: "ff ca 00 00 00"), SpikeApdu.getUid)
        XCTAssertNil(SpikeLog.bytes(fromHex: "ABC"))
    }

    func testLogRenderStampsAndGates() {
        let date = Date(timeIntervalSince1970: 3661.5)
        let log = SpikeLog(now: { date })
        log.add(.tx, "FF CA")
        log.gate("G3", "PASS")
        let out = log.render(header: "H")
        XCTAssertEqual(out, "H\n01:01:01.500Z TX FF CA\n01:01:01.500Z GATE G3 PASS\n--- gate verdicts ---\nG3 PASS")
    }

    func testFrameEncodeBothOrdersAndParse() {
        let frame = SpikeBleFrame(slot: 0, auth: 0, hostSeq: 1, readerSeq: 0, message: Data(repeating: 0xAB, count: 258))
        let be = frame.encode(.bigEndian), le = frame.encode(.littleEndian)
        XCTAssertEqual([UInt8](be)[2...3], [0x01, 0x02])
        XCTAssertEqual([UInt8](le)[2...3], [0x02, 0x01])
        XCTAssertEqual(SpikeBleFrame.parse(be, .bigEndian), .success(frame))
        XCTAssertEqual(SpikeBleFrame.parse(le, .littleEndian), .success(frame))
        XCTAssertEqual(SpikeBleFrame.parse(be, .littleEndian), .failure(.length))
    }

    func testFrameChecksumAndFraming() {
        let f = SpikeBleFrame(slot: 0, auth: 0, hostSeq: 1, readerSeq: 0, message: Data([0x65])).encode(.bigEndian)
        var bad = f
        bad[bad.count - 2] ^= 0xFF
        XCTAssertEqual(SpikeBleFrame.parse(bad, .bigEndian), .failure(.checksum))
        XCTAssertEqual(SpikeBleFrame.parse(Data([0x00]), .bigEndian), .failure(.short))
        XCTAssertEqual([UInt8](f).first, 0x55)
        XCTAssertEqual([UInt8](f).last, 0xAA)
        XCTAssertEqual(f[f.count - 2], SpikeBleFrame.checksum(f.subdata(in: 1..<(f.count - 2))))
    }

    func testChunksAndAssembler() {
        let frame = SpikeBleFrame(slot: 0, auth: 0, hostSeq: 2, readerSeq: 0, message: Data(repeating: 1, count: 50)).encode(.bigEndian)
        let parts = SpikeBleFrame.chunks(frame, size: 20)
        XCTAssertEqual(parts.map(\.count), [20, 20, 19])
        var assembler = SpikeFrameAssembler()
        XCTAssertNil(assembler.feed(parts[0]))
        XCTAssertNil(assembler.feed(parts[1]))
        XCTAssertEqual(assembler.feed(parts[2]), frame)
        XCTAssertNil(assembler.feed(Data([0x01])), "garbage before a start byte is dropped")
    }

    func testCcidMessages() {
        XCTAssertEqual(SpikeCcid.slotStatus(seq: 7), Data([0x65, 0, 0, 0, 0, 0, 7, 0, 0, 0]))
        XCTAssertEqual(SpikeCcid.xfrBlock(SpikeApdu.getUid, seq: 1).prefix(10), Data([0x6F, 5, 0, 0, 0, 0, 1, 0, 0, 0]))
        XCTAssertEqual(SpikeCcid.reader(0x77), Data([0xE0, 0, 0, 0x77, 0]))
    }

    func testApduHelpersAndNdefUri() {
        XCTAssertTrue(SpikeApdu.isSuccess(Data([0x01, 0x90, 0x00])))
        XCTAssertFalse(SpikeApdu.isSuccess(Data([0x6A, 0x82])))
        XCTAssertEqual(SpikeApdu.readBinary(offset: 2, length: 0xF0), Data([0x00, 0xB0, 0x00, 0x02, 0xF0]))
        let url = "passbook.mobile/t?p=1"
        let record = Data([0xD1, 0x01, UInt8(url.utf8.count + 1), 0x55, 0x04]) + Data(url.utf8)
        XCTAssertEqual(SpikeApdu.ndefUri(record), "https://passbook.mobile/t?p=1")
        XCTAssertNil(SpikeApdu.ndefUri(Data([0xD1, 0x01])))
    }
}
