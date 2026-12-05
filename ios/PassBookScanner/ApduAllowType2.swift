import Foundation

/// The Type 2 and Type 4 halves of the `write` allow-list: copies of `reader-allow-write.ts` and
/// `reader-allow-type4.ts`, checked against the shared vectors.
enum Type2Chip: String, Sendable, CaseIterable {
    case ntag213, ntag215, ntag216, mf0ul11, mf0ul21, mf0ulc, unknown

    struct Row {
        let userLast: Int
        let lock: Int?
        let dynLock: (Int, Int, Int)?
        let format: Int?
        let cfg: (cfg0: Int, cfg1: Int, pwd: Int, pack: Int)?
    }

    private static func ntag(_ userLast: Int, _ dynLock: (Int, Int, Int), _ format: Int? = nil) -> Row {
        Row(userLast: userLast, lock: userLast + 1, dynLock: dynLock, format: format,
            cfg: (userLast + 2, userLast + 3, userLast + 4, userLast + 5))
    }

    var row: Row? {
        switch self {
        case .ntag213: Self.ntag(0x27, (0xFF, 0x0F, 0x3F))
        case .ntag215: Self.ntag(0x81, (0xFF, 0x00, 0x0F))
        case .ntag216: Self.ntag(0xE1, (0xFF, 0x3F, 0x7F))
        case .mf0ul11: Row(userLast: 0x0F, lock: nil, dynLock: nil, format: 0x06, cfg: (0x10, 0x11, 0x12, 0x13))
        case .mf0ul21: Self.ntag(0x23, (0xFF, 0x03, 0x1F), 0x10)
        case .mf0ulc: Row(userLast: 0x27, lock: 0x28, dynLock: (0xFF, 0xFF, 0x00), format: 0x12, cfg: nil)
        case .unknown: nil
        }
    }

    /// `GET_VERSION` answer (8 bytes, hex, no status word) to a chip.
    static func fromVersion(_ hex: String) -> Type2Chip {
        let v = hex.uppercased()
        guard v.count == 16, v.hasPrefix("0004"), v.hasSuffix("03") else { return .unknown }
        let chars = Array(v)
        let kind = String(chars[4..<8])
        let size = String(chars[12..<14])
        switch (kind, size) {
        case ("0402", "0F"): return .ntag213
        case ("0402", "11"): return .ntag215
        case ("0402", "13"): return .ntag216
        case ("0301", "0B"): return .mf0ul11
        case ("0301", "0E"): return .mf0ul21
        default: return .unknown
        }
    }
}

struct Type2Context {
    var chip: Type2Chip
    var ccSize: Int?
}

/// The level a verified hold allows: `none` user pages only, `password` also PWD, PACK and CFG, `permanent` also lock bits and CFGLCK.
enum TagLock: String {
    case none, password, permanent

    /// The level a shell applies: the hold's verdict when the page asked for a lock, else `none` (a flag only narrows).
    static func effective(pageLock: Bool, verdict: TagLock) -> TagLock { pageLock ? verdict : .none }
}

enum Type2Rules {
    static func pageOk(_ ctx: Type2Context, page: Int, data: [UInt8], lock: TagLock) -> Bool {
        let pw = lock != .none
        let perm = lock == .permanent
        let row = ctx.chip.row
        let userLast = row?.userLast ?? (ctx.ccSize.map { min(0x27, 3 + $0 * 2) } ?? 3)
        if page >= 4 && page <= userLast { return true }
        guard let row, data.count == 4 else { return false }
        if page == row.lock {
            guard perm, let m = row.dynLock, data[3] == 0 else { return false }
            return Int(data[0]) & ~m.0 == 0 && Int(data[1]) & ~m.1 == 0 && Int(data[2]) & ~m.2 == 0
        }
        if page == 2 { return perm && data == [0, 0, 0xFF, 0xFF] }
        if page == 3 {
            if perm && data == [0, 0, 0, 15] { return true }
            if let f = row.format { return data == [0xE1, 0x10, UInt8(f), 0] }
            return false
        }
        guard let c = row.cfg else { return false }
        if page == c.cfg0 { return pw && data[3] >= 4 }
        if page == c.cfg1 {
            let access = data[0]
            return pw && access & 0x80 == 0 && access & 0x07 == 0 && (perm || access & 0x40 == 0)
        }
        return pw && (page == c.pwd || page == c.pack)
    }

    /// One Type 2 write command (command byte first): `A2 page d0..d3` or `1B pwd0..pwd3`.
    static func writeOk(_ cmd: [UInt8], _ ctx: Type2Context, lock: TagLock) -> Bool {
        guard let first = cmd.first else { return false }
        if first == 0x1B { return lock != .none && cmd.count == 5 && ctx.chip != .unknown && ctx.chip != .mf0ulc }
        guard first == 0xA2, cmd.count == 6 else { return false }
        return pageOk(ctx, page: Int(cmd[1]), data: Array(cmd[2...]), lock: lock)
    }

    /// `FF D6 00 page 04 d0..d3`: PC/SC update binary of one 4-byte page.
    static func pageUpdateOk(_ b: [UInt8], _ ctx: Type2Context, lock: TagLock) -> Bool {
        b.count == 9 && b[2] == 0 && b[4] == 4 && pageOk(ctx, page: Int(b[3]), data: Array(b[5...]), lock: lock)
    }

    /// `3A start end` FAST_READ stays inside the 520-hex response limit: at most 64 pages.
    static func fastReadOk(_ cmd: [UInt8]) -> Bool {
        cmd.count == 3 && cmd[2] >= cmd[1] && cmd[2] - cmd[1] <= 63
    }
}

/// Type 4: `00 D6` is allowed only on the NDEF file, after select AID, select CC, read CC and select the
/// file the CC names, each answered `9000`. The native layer keeps one gate per card session.
struct Type4Gate: Equatable, Sendable {
    struct CC: Equatable, Sendable {
        var mlc: Int
        var fileId: Int
        var max: Int
        var write: Int
    }

    enum Selected: Sendable { case none, cc, ndef }
    var aid = false
    var selected: Selected = .none
    var cc: CC?
    /// True until `Type4.probe` cleared the card; every reset of the sequence keeps it, and `writeOk` refuses while it is set.
    var secure = true
}

enum Type4 {
    static let ndefAid = "D2760000850101"
    private static let ccFile = 0xE103

    private static func word(_ b: [UInt8], _ i: Int) -> Int {
        (i < b.count ? Int(b[i]) << 8 : 0) | (i + 1 < b.count ? Int(b[i + 1]) : 0)
    }

    private static func parseCc(_ b: [UInt8]) -> Type4Gate.CC? {
        guard b.count >= 15, b[7] == 0x04, b[8] == 0x06 else { return nil }
        return Type4Gate.CC(mlc: word(b, 5), fileId: word(b, 9), max: word(b, 11), write: Int(b[14]))
    }

    /// The gate after the card start `GetVersion` (`90 60 00 00 00`). `resp` is the answer with its status word, or empty when
    /// the exchange failed or timed out. Vendor 04 (any NXP DESFire family type) or no usable answer is secure.
    static func probe(_ g: Type4Gate, resp: String) -> Type4Gate {
        var next = g
        let r = ApduAllowList.bytes(resp)
        next.secure = r.map { $0.count < 2 || ($0.count >= 3 && $0[0] == 0x04) || ($0[$0.count - 2] == 0x91 && !($0.count == 9 && $0[8] == 0xAF)) } ?? true
        return next
    }

    private static func reset(_ g: Type4Gate) -> Type4Gate {
        var next = Type4Gate()
        next.secure = g.secure
        return next
    }

    /// The gate after one exchange. `resp` is the card's answer with the status word.
    static func observe(_ g: Type4Gate, apdu: String, resp: String) -> Type4Gate {
        guard let a = ApduAllowList.bytes(apdu), a.count >= 4 else { return g }
        let r = ApduAllowList.bytes(resp)
        let ok = r.map { $0.count >= 2 && word($0, $0.count - 2) == 0x9000 } ?? false
        let (cla, ins, p1) = (a[0], a[1], a[2])
        guard cla == 0, ins == 0xA4 || ins == 0xB0 || ins == 0xD6 else { return g }
        if ins == 0xB0 {
            if !ok || p1 & 0x80 != 0 { return reset(g) }
            var next = g
            if g.selected == .cc, p1 == 0, a[3] == 0, let r { next.cc = parseCc(Array(r.dropLast(2))) ?? g.cc }
            return next
        }
        if !ok || ins == 0xD6 { return ok ? g : reset(g) }
        let data = a.count > 5 ? Array(a[5..<min(a.count, 5 + Int(a[4]))]) : []
        if p1 == 0x04 && ApduAllowList.hex(data) == ndefAid { var next = Type4Gate(aid: true); next.secure = g.secure; return next }
        if p1 == 0x00, g.aid, data.count == 2 {
            let id = word(data, 0)
            var next = g
            if id == ccFile { next.selected = .cc; return next }
            if let cc = g.cc, id == cc.fileId { next.selected = .ndef; return next }
        }
        return reset(g)
    }

    /// `00 D6 P1 P2 Lc data` on the selected NDEF file; P1 bit 8 (short file id) and trailing bytes are refused.
    static func writeOk(_ g: Type4Gate, _ b: [UInt8]) -> Bool {
        guard !g.secure, b.count >= 5, b[0] == 0, b[1] == 0xD6, g.selected == .ndef, let cc = g.cc, cc.write == 0 else { return false }
        let lc = Int(b[4])
        if b[2] & 0x80 != 0 || lc == 0 || b.count != 5 + lc { return false }
        return lc <= cc.mlc && (Int(b[2]) << 8 | Int(b[3])) + lc <= cc.max
    }
}
