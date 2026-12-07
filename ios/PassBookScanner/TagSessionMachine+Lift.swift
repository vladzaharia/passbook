import CommonCrypto
import Foundation

// The one-frame lift of the zero-key refusal for blank keying (`blank-keying.md` §5, I9b). Under a hold the shell
// fetched and verified itself, with purpose `blank`, a challenge and a part 2 hash, the one AuthenticateEV2First
// part 2 the server built may go to the card. Everything else under the zero key stays refused. `frames` are never
// logged.

/// The reader a session runs on. Keying is refused on Bluetooth until L-1 flips (a transcript on the reader link
/// exposes the keys), whatever the hold says.
enum SessionTransport: Sendable {
    case builtin, usb, bluetooth

    var mayLift: Bool { self != .bluetooth }
}

/// The lift a verified bound hold grants this session. `deadlineMs` is on the monotonic clock, taken at fetch time.
struct BlankLift: Equatable {
    let holdId: String
    let uid: String
    /// Lower-case hex of the card challenge E(RndB) and of SHA-256 over the 32 data bytes of part 2.
    let challenge: String
    let part2Sha256: String
    var deadlineMs: Int
    var spent = false
}

extension HoldBind {
    /// The contract compares binds case-insensitively.
    func sameAs(_ other: HoldBind?) -> Bool {
        guard let other else { return false }
        return challenge.lowercased() == other.challenge.lowercased() && part2Sha256.lowercased() == other.part2Sha256.lowercased()
    }
}

extension TagSessionMachine {
    /// Sets the lift from a verdict that was just armed (`deadlineMs` is already the fetch-time monotonic deadline).
    /// A re-fetch of the same hold refreshes the deadline and keeps the spent flag; it never makes a new lift.
    func setLift(_ active: Active, _ verdict: HoldVerdict, holdId: String) {
        guard verdict.purpose == .blank, let bind = verdict.bind, let deadline = active.deadlineMs,
              let uid = active.tag?.read.uid else { return }
        if active.lift != nil {
            active.lift?.deadlineMs = deadline
        } else {
            active.lift = BlankLift(holdId: holdId, uid: uid.uppercased(), challenge: bind.challenge.lowercased(),
                                    part2Sha256: bind.part2Sha256.lowercased(), deadlineMs: deadline)
        }
    }

    /// True, and spends the lift, only when every condition holds: a program session, a verified blank hold with a
    /// bind, an unspent lift of this session and hold, a reader that is not Bluetooth, the natively read UID, the
    /// card's own challenge equal to the hold's, SHA-256 of `frame[5..<37]` equal to the hold's, and the monotonic
    /// deadline not reached.
    func spendLift(_ active: Active, _ frame: [UInt8]) -> Bool {
        guard transport.mayLift, active.intent == .program, active.verdict?.purpose == .blank,
              let lift = active.lift, !lift.spent, lift.holdId == active.holdId,
              lift.uid == active.tag?.read.uid?.uppercased(),
              case .challenge(let challenge)? = active.challenge, ApduAllowList.hex(challenge).lowercased() == lift.challenge,
              frame.count == 37 || frame.count == 38, Self.sha256Hex(Array(frame[5..<37])) == lift.part2Sha256,
              clock.monotonicMs < lift.deadlineMs else { return false }
        active.lift?.spent = true
        return true
    }

    /// Lower-case hex SHA-256.
    static func sha256Hex(_ bytes: [UInt8]) -> String {
        var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
        CC_SHA256(bytes, CC_LONG(bytes.count), &digest)
        return digest.map { String(format: "%02x", $0) }.joined()
    }
}
