import Foundation

/// The tag session's APDU allow-list: a Swift copy of `isApduAllowed` and `isType2FrameAllowed` in
/// `src/shared/contracts/reader-bridge.ts`, checked against `test/vectors/reader-allow-list.json`.
/// The shell enforces it whatever the page asks; the hold the page names is not a control.
enum ReaderIntent: String, Sendable {
    case read, write, program
}

enum ApduAllowList {
    struct Options {
        var passThrough = false
        var chip: Type2Chip = .unknown
        var ccSize: Int?
        var lock: TagLock = .none
        var type4: Type4Gate?
        /// The last answer was `91AF` to `90 60` or `90 AF`: the continuation is allowed (read only).
        var versionPending = false
        /// A `program` hold with purpose `blank` and no bind yet: only part 1, `90 AF` and the keyless reads pass.
        var blankUnbound = false
    }

    /// The keyless NTAG 424 reads `read` allows (G-8): GetVersion, its continuation while pending, Read_Sig address 00.
    static func keylessReadOk(_ hex: String, versionPending: Bool) -> Bool {
        let h = hex.uppercased()
        return h == "9060000000" || h == "903C0000010000" || (h == "90AF000000" && versionPending)
    }

    /// NTAG 424 native commands the `program` list wraps (`90 xx 00 00`).
    static let programNativeIns: Set<UInt8> = [0x71, 0xAF, 0x60, 0x64, 0xF5, 0x5F, 0xC4, 0x8D, 0x3C]
    /// What a blank `program` hold admits before it carries a bind: no WriteData, ChangeFileSettings or ChangeKey.
    static let blankUnboundNativeIns: Set<UInt8> = [0x71, 0xAF, 0x60, 0x64, 0xF5, 0x3C]
    /// Native commands the `FF 00 00 00 Lc` pass-through may carry, with the exact Lc each takes.
    static let passThroughLc: [UInt8: Int] = [48: 2, 58: 3, 96: 1, 60: 2]

    /// Hex of an even length, at most 520 characters; nil otherwise.
    static func bytes(_ hex: String) -> [UInt8]? {
        let chars = Array(hex.utf8)
        guard !chars.isEmpty, chars.count <= 520, chars.count.isMultiple(of: 2) else { return nil }
        var out: [UInt8] = []
        out.reserveCapacity(chars.count / 2)
        var index = 0
        while index < chars.count {
            guard let high = nibble(chars[index]), let low = nibble(chars[index + 1]) else { return nil }
            out.append(high << 4 | low)
            index += 2
        }
        return out
    }

    private static func nibble(_ c: UInt8) -> UInt8? {
        switch c {
        case 0x30...0x39: c - 0x30
        case 0x41...0x46: c - 0x41 + 10
        case 0x61...0x66: c - 0x61 + 10
        default: nil
        }
    }

    static func hex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02X", $0) }.joined()
    }

    /// `[Lc data] [Le]` after a 4-byte header: empty, Le only, or Lc plus data with an optional Le.
    private static func bodyWellFormed(_ b: [UInt8]) -> Bool {
        let rest = b.count - 4
        if rest <= 1 { return true }
        let lc = Int(b[4])
        return rest == 1 + lc || rest == 2 + lc
    }

    static func isAllowed(_ hex: String, intent: ReaderIntent, options: Options = Options()) -> Bool {
        guard let b = bytes(hex), b.count >= 4 else { return false }
        let (cla, ins, p1, p2) = (b[0], b[1], b[2], b[3])
        let ctx = Type2Context(chip: options.chip, ccSize: options.ccSize)
        if cla == 0xFF {
            if ins == 0xCA { return b.count == 5 && p2 == 0 && b[4] == 0 && (p1 == 0 || p1 == 1) }
            if ins == 0xB0 { return b.count == 5 && p1 == 0 }
            if ins == 0x00, p1 == 0, p2 == 0, options.passThrough {
                if b.count > 5, let want = passThroughLc[b[5]], Int(b[4]) == want, b.count == 5 + want {
                    return b[5] != 0x3A || Type2Rules.fastReadOk(Array(b[5...]))
                }
                return intent == .write && Int(b[4]) == b.count - 5
                    && Type2Rules.writeOk(Array(b[5...]), ctx, lock: options.lock)
            }
            return intent == .write && ins == 0xD6 && Type2Rules.pageUpdateOk(b, ctx, lock: options.lock)
        }
        if cla == 0x00 {
            if intent == .write && ins == 0xD6 {
                guard let gate = options.type4 else { return false }
                return Type4.writeOk(gate, b)
            }
            return (ins == 0xA4 || ins == 0xB0) && bodyWellFormed(b)
        }
        if intent == .read, cla == 0x90 { return keylessReadOk(hex, versionPending: options.versionPending) }
        if intent == .program, cla == 0x90, p1 == 0, p2 == 0 {
            let allowed = options.blankUnbound ? blankUnboundNativeIns : programNativeIns
            return allowed.contains(ins) && bodyWellFormed(b)
        }
        return false
    }

    /// Raw Type 2 frames for the `tagCommand` op: the `read` commands plus the `write` ones.
    static func isType2FrameAllowed(_ hex: String, chip: Type2Chip = .unknown, ccSize: Int? = nil, lock: TagLock = .none) -> Bool {
        guard let b = bytes(hex) else { return false }
        if passThroughLc[b[0]] == b.count { return b[0] != 0x3A || Type2Rules.fastReadOk(b) }
        return Type2Rules.writeOk(b, Type2Context(chip: chip, ccSize: ccSize), lock: lock)
    }
}
