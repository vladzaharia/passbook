import Foundation

/// NR-S1 spike: ACS BLE frame `55 · slot · len(2) · auth · hostSeq · readerSeq · CCID message · XOR · AA`
/// (REF v2.02 §5.2.3). The byte order of `len` is gap G2, so both are built and parsed.
enum SpikeLenOrder: String, CaseIterable {
    case bigEndian = "BE"
    case littleEndian = "LE"
}

struct SpikeBleFrame: Equatable {
    var slot: UInt8
    var auth: UInt8
    var hostSeq: UInt8
    var readerSeq: UInt8
    var message: Data

    static let start: UInt8 = 0x55
    static let end: UInt8 = 0xAA

    static func checksum(_ body: Data) -> UInt8 { body.reduce(0) { $0 ^ $1 } }

    func encode(_ order: SpikeLenOrder) -> Data {
        let count = UInt16(message.count)
        let hi = UInt8(count >> 8), lo = UInt8(count & 0xFF)
        var body = Data([slot, order == .bigEndian ? hi : lo, order == .bigEndian ? lo : hi, auth, hostSeq, readerSeq])
        body.append(message)
        var out = Data([Self.start])
        out.append(body)
        out.append(Self.checksum(body))
        out.append(Self.end)
        return out
    }

    enum ParseError: Error, Equatable { case short, start, end, length, checksum }

    static func parse(_ data: Data, _ order: SpikeLenOrder) -> Result<SpikeBleFrame, ParseError> {
        let b = [UInt8](data)
        guard b.count >= 9 else { return .failure(.short) }
        guard b[0] == start else { return .failure(.start) }
        guard b[b.count - 1] == end else { return .failure(.end) }
        let len = order == .bigEndian ? Int(b[2]) << 8 | Int(b[3]) : Int(b[3]) << 8 | Int(b[2])
        guard b.count == 9 + len else { return .failure(.length) }
        let body = Data(b[1..<(b.count - 2)])
        guard checksum(body) == b[b.count - 2] else { return .failure(.checksum) }
        return .success(SpikeBleFrame(slot: b[1], auth: b[4], hostSeq: b[5], readerSeq: b[6], message: Data(b[7..<(7 + len)])))
    }

    /// Whichever order parses, for the notify dump. Empty when neither does.
    static func parseEither(_ data: Data) -> [(SpikeLenOrder, SpikeBleFrame)] {
        SpikeLenOrder.allCases.compactMap { order in
            if case .success(let frame) = parse(data, order) { return (order, frame) }
            return nil
        }
    }

    /// Splits `data` into writes of at most `size` bytes.
    static func chunks(_ data: Data, size: Int) -> [Data] {
        guard size > 0 else { return [] }
        return stride(from: 0, to: data.count, by: size).map { data.subdata(in: $0..<min($0 + size, data.count)) }
    }
}

/// Reassembles notify chunks into one frame: a frame starts at `55` and ends when `AA` closes a buffer that
/// parses in either order.
struct SpikeFrameAssembler {
    private(set) var buffer = Data()

    mutating func feed(_ chunk: Data) -> Data? {
        if buffer.isEmpty, chunk.first != SpikeBleFrame.start { return nil }
        buffer.append(chunk)
        guard buffer.last == SpikeBleFrame.end, !SpikeBleFrame.parseEither(buffer).isEmpty else { return nil }
        defer { buffer = Data() }
        return buffer
    }

    mutating func reset() { buffer = Data() }
}

/// CCID bulk messages (10-byte header, `dwLength` little endian) as ACS carries them in the frame.
enum SpikeCcid {
    static func header(_ type: UInt8, length: Int, slot: UInt8, seq: UInt8, extra: [UInt8] = [0, 0, 0]) -> Data {
        var d = Data([type])
        withUnsafeBytes(of: UInt32(length).littleEndian) { d.append(contentsOf: $0) }
        d.append(contentsOf: [slot, seq] + extra)
        return d
    }

    static func powerOn(slot: UInt8 = 0, seq: UInt8) -> Data { header(0x62, length: 0, slot: slot, seq: seq) }
    static func slotStatus(slot: UInt8 = 0, seq: UInt8) -> Data { header(0x65, length: 0, slot: slot, seq: seq) }

    static func xfrBlock(_ apdu: Data, slot: UInt8 = 0, seq: UInt8) -> Data {
        var d = header(0x6F, length: apdu.count, slot: slot, seq: seq)
        d.append(apdu)
        return d
    }

    static func escape(_ command: Data, slot: UInt8 = 0, seq: UInt8) -> Data {
        var d = header(0x6B, length: command.count, slot: slot, seq: seq)
        d.append(command)
        return d
    }

    /// `E0 00 00 <code> <len> ...` reader commands (77 mode, 52 battery, 48 standby read is 50).
    static func reader(_ code: UInt8, _ payload: [UInt8] = [0x00]) -> Data {
        Data([0xE0, 0x00, 0x00, code] + payload)
    }

    static func describe(_ type: UInt8) -> String {
        switch type {
        case 0x80: return "DataBlock"
        case 0x81: return "SlotStatus"
        case 0x82: return "Parameters"
        case 0x83: return "Escape"
        case 0x53: return "ErrorAck"
        case 0x50: return "CardNotify"
        case 0x52: return "StandbyNotify"
        default: return String(format: "%02X", type)
        }
    }
}
