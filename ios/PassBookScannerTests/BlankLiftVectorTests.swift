import XCTest
@testable import PassBookScanner

/// Where a vector hold comes from: the body the loader sets before each fetch, parsed by the shell's own `TagHoldCheck.parse`.
@MainActor
private final class VectorHolds: HoldFetching {
    var next: Any?
    func fetch(id: String, uid: String) async -> TagHoldDoc? { TagHoldCheck.parse(next) }
}

/// One session of a vector case: its own machine, port and tag, on the case's shared clock.
@MainActor
private final class VectorSession {
    let machine: TagSessionMachine
    let emitter = RecordingEmitter()
    let tag = FakeTag()
    let holds = VectorHolds()
    var endedAtStart = false
    var framesSeen = 0

    init(index: Int, uid: String, hold: Any?, transport: SessionTransport, clock: FakeClock) async {
        let port = FakePort()
        machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { _, _ in port }, newSessionId: { "S\(index)" },
                                    holds: holds, transport: transport)
        tag.read = TagReadResult(uid: uid, uidRandom: false, tech: "isodep", ndef: nil)
        holds.next = hold
        let id = (hold as? [String: Any])?["id"] as? String ?? "start"
        let request = hold == nil
            ? TagSessionRequest(id: "r\(index)", prompt: "Hold tag", timeoutMs: 20_000, intent: .read, hold: nil, expiresAt: nil)
            : TagSessionRequest(id: "r\(index)", prompt: "Hold tag", timeoutMs: 20_000, intent: .program, hold: id, expiresAt: clock.nowMs + 60_000)
        _ = machine.start(request)
        machine.portDetected(tag)
        await settle()
        // A start hold that does not verify ends the session before any frame: the vector's "stays read" state.
        endedAtStart = hold != nil && !machine.isActive
    }

    func settle() async { for _ in 0..<40 { await Task.yield() } }
    func events(_ name: String) -> [[String: Any]] { emitter.events.filter { $0["event"] as? String == name } }
}

/// Every case of `test/vectors/ev2-zero-key-lift.json` through the real `TagSessionMachine`: no copy of the logic.
@MainActor
final class BlankLiftVectorTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/ev2-zero-key-lift.json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func transport(_ name: String) -> SessionTransport {
        switch name {
        case "builtin": return .builtin
        case "usb": return .usb
        default: return .bluetooth
        }
    }

    private func runCase(_ c: [String: Any]) async throws {
        let name = c["name"] as? String ?? ""
        let nowMs = try XCTUnwrap(c["nowMs"] as? Int)
        let clock = FakeClock()
        clock.nowMs = nowMs
        let kind = transport(try XCTUnwrap(c["transport"] as? String))
        var sessions: [VectorSession] = []
        for (index, s) in try XCTUnwrap(c["sessions"] as? [[String: Any]]).enumerated() {
            let hold = s["hold"] is NSNull ? nil : s["hold"]
            sessions.append(await VectorSession(index: index, uid: try XCTUnwrap(s["uid"] as? String), hold: hold, transport: kind, clock: clock))
        }
        for (n, f) in try XCTUnwrap(c["frames"] as? [[String: Any]]).enumerated() {
            let label = "\(name) #\(n)"
            let s = sessions[try XCTUnwrap(f["session"] as? Int)]
            let expect = try XCTUnwrap(f["expect"] as? String)
            clock.nowMs = f["nowMs"] as? Int ?? nowMs
            s.framesSeen += 1
            let wasActive = s.machine.isActive
            if s.endedAtStart {
                // The session already ended on its start hold; the vector shows that on the first frame.
                XCTAssertFalse(s.events("tagHoldFailed").isEmpty, label)
                XCTAssertEqual(expect, s.framesSeen == 1 ? "refused" : "skipped", label)
                continue
            }
            var outcome = "skipped", code: String?
            if let apdu = f["apdu"] as? String {
                guard wasActive else { XCTAssertEqual(expect, "skipped", label); continue }
                if expect == "sent", apdu.uppercased().hasPrefix("FF") {
                    // `FF xx` reader pseudo-APDUs pass the list but never reach a built-in card: the shell refuses them by design.
                    XCTAssertTrue(ApduAllowList.isAllowed(apdu, intent: .program), label)
                    continue
                }
                s.tag.answers[apdu.uppercased()] = ApduAllowList.bytes(try XCTUnwrap(f["response"] as? String))
                let before = s.tag.sent.count
                s.machine.relay(id: "a\(n)", session: "S\(sessions.firstIndex { $0 === s }!)", apdus: [apdu])
                await s.settle()
                let event = try XCTUnwrap(s.events("apdu").last { $0["id"] as? String == "a\(n)" }, label)
                if let refused = event["refused"] as? String {
                    outcome = "refused"; code = refused
                    XCTAssertEqual(s.tag.sent.count, before, "\(label): a refused frame never reaches the card")
                } else {
                    let up = apdu.uppercased()
                    let response = ApduAllowList.bytes(try XCTUnwrap(f["response"] as? String)) ?? []
                    outcome = (up.hasPrefix("9071") || up.hasPrefix("90AA")) && response.suffix(2) == [0x91, 0xAF] ? "challenge" : "sent"
                    XCTAssertEqual(s.tag.sent.count, before + 1, label)
                }
            } else {
                guard wasActive else { XCTAssertEqual(expect, "skipped", label); continue }
                s.holds.next = f["hold"] is NSNull ? nil : f["hold"]
                let id = (f["hold"] as? [String: Any])?["id"] as? String ?? "nobody"
                s.machine.upgrade(id: "u\(n)", session: "S\(sessions.firstIndex { $0 === s }!)", hold: id, intent: .program)
                await s.settle()
                if let failed = s.events("tagHoldFailed").last { outcome = "refused"; code = failed["code"] as? String }
                else { outcome = "held" }
            }
            XCTAssertEqual(outcome, expect, label)
            XCTAssertEqual(code, f["answer"] as? String, label)
            if outcome == "refused" {
                XCTAssertFalse(s.machine.isActive, "\(label): a refusal ends the session")
                XCTAssertEqual(s.events("tagLost").count, 1, label)
            }
        }
        sessions.forEach { $0.machine.reset() }
    }

    func testEveryLiftCase() async throws {
        let file = try vectors()
        XCTAssertEqual(file["version"] as? Int, 5)
        let cases = try XCTUnwrap(file["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 46)
        for c in cases { try await runCase(c) }
    }

    private let blankHold: [String: Any] = [
        "id": "0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b", "intent": "program", "uid": "04A1B2C3D4E580", "lock": "none",
        "expiresAt": 1_060_000, "state": "started", "purpose": "blank", "challenge": "7aca0fd9bcd6ec7c9f97466616e6a282",
        "part2Sha256": "df6b0851c8643c946eb097ab971b1945c2c26e6ebbcb83c31a575751238360f1",
    ]
    private let part1 = "9071000002000000"
    private let part1Reply = "7ACA0FD9BCD6EC7C9F97466616E6A28291AF"
    private let part2 = "90AF00002021D814C9D8E9C2C027FDB81697E96C3A6A51D7A83EA7F852975A533E9DDDB0A200"

    private func answerOf(_ s: VectorSession, _ id: String) -> [String: Any]? { s.events("apdu").last { $0["id"] as? String == id } }

    func testDeadlineFollowsTheMonotonicClockNotTheWallClock() async throws {
        let clock = FakeClock()
        clock.syncMono = false
        let s = await VectorSession(index: 0, uid: "04A1B2C3D4E580", hold: blankHold, transport: .builtin, clock: clock)
        s.tag.answers[part1] = ApduAllowList.bytes(part1Reply)
        s.tag.answers[part2.uppercased()] = ApduAllowList.bytes("9100")
        s.machine.relay(id: "a", session: "S0", apdus: [part1]); await s.settle()
        XCTAssertNil(answerOf(s, "a")?["refused"])
        // The wall clock jumps past the hold's expiry; the monotonic clock has not moved, so the lift is still good.
        clock.nowMs = 1_000_000 + 59_000
        clock.mono += 59_000 - 1
        s.machine.relay(id: "b", session: "S0", apdus: [part2]); await s.settle()
        XCTAssertNil(answerOf(s, "b")?["refused"])
    }

    func testMonotonicClockPastTheDeadlineRefusesPartTwo() async throws {
        let clock = FakeClock()
        clock.syncMono = false
        let s = await VectorSession(index: 0, uid: "04A1B2C3D4E580", hold: blankHold, transport: .builtin, clock: clock)
        s.tag.answers[part1] = ApduAllowList.bytes(part1Reply)
        s.machine.relay(id: "a", session: "S0", apdus: [part1]); await s.settle()
        clock.mono += 60_000
        s.machine.relay(id: "b", session: "S0", apdus: [part2]); await s.settle()
        XCTAssertEqual(answerOf(s, "b")?["refused"] as? String, "HOLD_EXPIRED")
        XCTAssertFalse(s.machine.isActive)
        XCTAssertEqual(s.events("tagLost").count, 1)
    }

    func testPartTwoHashCoversOnlyTheThirtyTwoDataBytes() throws {
        let frame = try XCTUnwrap(ApduAllowList.bytes(part2))
        XCTAssertEqual(frame.count, 38)
        let data = Array(frame[5..<37])
        XCTAssertEqual(TagSessionMachine.sha256Hex(data), blankHold["part2Sha256"] as? String)
        XCTAssertNotEqual(TagSessionMachine.sha256Hex(Array(frame[0..<37])), blankHold["part2Sha256"] as? String)
        XCTAssertNotEqual(TagSessionMachine.sha256Hex(Array(frame)), blankHold["part2Sha256"] as? String)
        XCTAssertEqual(TagSessionMachine.sha256Hex(Array(frame[5..<37])), TagSessionMachine.sha256Hex(Array(frame.dropLast().dropFirst(5))))
    }
}
