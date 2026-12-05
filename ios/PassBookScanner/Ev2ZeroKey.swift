import CommonCrypto
import Foundation

/// Detects first keying of a factory NTAG 424 / DESFire EV2: an AES authentication under the public all-zero key.
/// The card's challenge E(RndB) and the reader's reply E(RndA||RndB') are decrypted with the zero key; RndB' is RndB
/// rotated left by one byte only when the key was zero. Pure; mirrors Android `Ev2ZeroKey`, checked against
/// `test/vectors/ev2-zero-key.json`.
enum Ev2ZeroKey {
    /// True when `part2` (32 bytes, E(RndA||RndB')) answers `challenge` (16 bytes, E(RndB)) under the zero key.
    static func matches(challenge: [UInt8], part2: [UInt8]) -> Bool {
        guard challenge.count == 16, part2.count == 32,
              let rndB = decrypt(challenge), let reply = decrypt(part2) else { return false }
        return (0..<16).allSatisfy { reply[16 + $0] == rndB[($0 + 1) % 16] }
    }

    /// What the last `90 71` or `90 AA` authentication left behind: the card's challenge, or a reply this shell
    /// cannot judge (LRP answers with another length), which fails closed.
    enum Pending: Equatable {
        case challenge([UInt8])
        case unjudgeable
    }

    /// True when `frame` is AuthenticateEV2First part two (90 AF 00 00 20, 32 bytes, optional Le) that is a first
    /// keying under the zero key, that follows a challenge this shell could not judge, or that has no challenge stored in this session.
    static func isZeroKeyReply(pending: Pending?, frame: [UInt8]) -> Bool {
        guard frame.count == 37 || frame.count == 38,
              frame[0] == 0x90, frame[1] == 0xAF, frame[4] == 0x20 else { return false }
        guard let pending else { return frame[2] == 0x00 && frame[3] == 0x00 }
        switch pending {
        case .unjudgeable: return true
        case .challenge(let challenge): return matches(challenge: challenge, part2: Array(frame[5..<37]))
        }
    }

    /// The state after an exchange. Only a `90 71` / `90 AA` answered `91AF` replaces it (a 16-byte challenge, or
    /// the sentinel for `90 71` with any other length); every other exchange leaves it alone.
    static func observe(_ pending: Pending?, apdu: [UInt8], response: [UInt8]) -> Pending? {
        guard apdu.count >= 2, apdu[0] == 0x90, apdu[1] == 0x71 || apdu[1] == 0xAA,
              response.count >= 2, response[response.count - 2] == 0x91, response[response.count - 1] == 0xAF else { return pending }
        if response.count == 18 { return .challenge(Array(response[0..<16])) }
        return apdu[1] == 0x71 ? .unjudgeable : pending
    }

    private static func decrypt(_ data: [UInt8]) -> [UInt8]? {
        var out = [UInt8](repeating: 0, count: data.count)
        var moved = 0
        let key = [UInt8](repeating: 0, count: 16), iv = [UInt8](repeating: 0, count: 16)
        let status = CCCrypt(CCOperation(kCCDecrypt), CCAlgorithm(kCCAlgorithmAES), 0, key, 16, iv,
                             data, data.count, &out, out.count, &moved)
        return status == kCCSuccess && moved == data.count ? out : nil
    }
}
