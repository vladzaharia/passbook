import XCTest
@testable import PassBookScanner

/// Every case in `test/vectors/ev2-zero-key.json`, the file the Java detector answers too, plus the session check.
@MainActor
final class Ev2ZeroKeyTests: XCTestCase {
    private func cases() throws -> [[String: Any]] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/ev2-zero-key.json"))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(json["cases"] as? [[String: Any]])
    }

    private func hex(_ s: String) -> [UInt8] { ApduAllowList.bytes(s) ?? [] }

    func testEveryVector() throws {
        let all = try cases()
        XCTAssertGreaterThanOrEqual(all.count, 5)
        for c in all {
            let name = c["name"] as? String ?? ""
            let challenge = hex(try XCTUnwrap(c["challenge"] as? String))
            let part2 = hex(try XCTUnwrap(c["part2"] as? String))
            let expected = try XCTUnwrap(c["zeroKey"] as? Bool)
            XCTAssertEqual(Ev2ZeroKey.matches(challenge: challenge, part2: part2), expected, name)
            if part2.count == 32 {
                let frame = [0x90, 0xAF, 0x00, 0x00, 0x20] + part2
                XCTAssertEqual(Ev2ZeroKey.isZeroKeyReply(pending: .challenge(challenge), frame: frame), expected, name)
                XCTAssertEqual(Ev2ZeroKey.isZeroKeyReply(pending: .challenge(challenge), frame: frame + [0x00]), expected, name)
            }
        }
    }

    func testObserveReplacesOnlyOnANewAuthenticationAnswered91AF() {
        let first = [UInt8](repeating: 0x11, count: 16), second = [UInt8](repeating: 0x22, count: 16)
        var state = Ev2ZeroKey.observe(nil, apdu: [0x90, 0x71, 0, 0, 0], response: first + [0x91, 0xAF])
        XCTAssertEqual(state, .challenge(first))
        state = Ev2ZeroKey.observe(state, apdu: [0x00, 0xA4, 0x04, 0x00], response: [0x90, 0x00])
        XCTAssertEqual(state, .challenge(first))
        state = Ev2ZeroKey.observe(state, apdu: [0x90, 0x71, 0, 0, 0], response: [0x91, 0x00])
        XCTAssertEqual(state, .challenge(first))
        state = Ev2ZeroKey.observe(state, apdu: [0x90, 0xAA, 0, 0, 0], response: second + [0x91, 0xAF])
        XCTAssertEqual(state, .challenge(second))
        state = Ev2ZeroKey.observe(state, apdu: [0x90, 0x71, 0, 0, 0], response: [UInt8](repeating: 0x33, count: 17) + [0x91, 0xAF])
        XCTAssertEqual(state, .unjudgeable)
        state = Ev2ZeroKey.observe(.challenge(first), apdu: [0x90, 0xAA, 0, 0, 0], response: [UInt8](repeating: 0x33, count: 17) + [0x91, 0xAF])
        XCTAssertEqual(state, .unjudgeable)
    }

    func testUnjudgeableChallengeRefusesAnyPartTwo() {
        let frame = [0x90, 0xAF, 0x00, 0x00, 0x20] + [UInt8](repeating: 0x44, count: 32)
        XCTAssertTrue(Ev2ZeroKey.isZeroKeyReply(pending: .unjudgeable, frame: frame))
        XCTAssertFalse(Ev2ZeroKey.isZeroKeyReply(pending: .unjudgeable, frame: [0x90, 0x60, 0, 0, 0]))
        XCTAssertTrue(Ev2ZeroKey.isZeroKeyReply(pending: nil, frame: frame))
        XCTAssertFalse(Ev2ZeroKey.isZeroKeyReply(pending: nil, frame: [0x90, 0xAF, 0x01, 0x00, 0x20] + [UInt8](repeating: 0x44, count: 32)))
    }

    private func session(_ part2Case: Bool, _ body: (TagSessionMachine, FakeTag, RecordingEmitter) async -> Void) async throws {
        let emitter = RecordingEmitter(), clock = FakeClock(), port = FakePort(), tag = FakeTag()
        let holds = StubHolds(now: { [clock] in clock.nowMs })
        holds.intent = .program
        let machine = TagSessionMachine(emitter: emitter, clock: clock, makePort: { _, _ in port }, newSessionId: { "S1" }, holds: holds)
        let request = TagSessionRequest(id: "r1", prompt: "Hold tag", timeoutMs: 20_000, intent: .program, hold: "h1", expiresAt: clock.nowMs + 60_000)
        XCTAssertEqual(machine.start(request), .started)
        machine.portDetected(tag)
        for _ in 0..<40 { await Task.yield() }
        await body(machine, tag, emitter)
    }

    private func run(zero: Bool) async throws -> (sent: [String], apdu: [String: Any], lost: Int) {
        let all = try cases()
        let c = try XCTUnwrap(all.first { ($0["zeroKey"] as? Bool) == zero && (($0["part2"] as? String)?.count == 64) })
        var out: (sent: [String], apdu: [String: Any], lost: Int) = ([], [:], 0)
        try await session(zero) { machine, tag, emitter in
            tag.answers["9071000000"] = hex(c["challenge"] as! String) + [0x91, 0xAF]
            let part2 = c["part2"] as! String
            machine.relay(id: "a1", session: "S1", apdus: ["9071000000"])
            for _ in 0..<30 { await Task.yield() }
            machine.relay(id: "a2", session: "S1", apdus: ["90AF000020\(part2)00"])
            for _ in 0..<30 { await Task.yield() }
            machine.relay(id: "a3", session: "S1", apdus: ["9060000000"])
            for _ in 0..<30 { await Task.yield() }
            out = (tag.sent, emitter.events.first { $0["id"] as? String == "a2" } ?? [:],
                   emitter.events.filter { $0["event"] as? String == "tagLost" }.count)
        }
        return out
    }

    func testZeroKeyAuthIsRefusedAndNoLaterFrameIsSent() async throws {
        let r = try await run(zero: true)
        XCTAssertEqual(r.sent.count, 1)
        XCTAssertEqual(r.apdu["refused"] as? String, "APDU_REFUSED")
        XCTAssertEqual((r.apdu["responses"] as? [String])?.count, 0)
        XCTAssertEqual(r.lost, 1)
    }

    func testASelectBetweenChallengeAndZeroKeyReplyDoesNotHideIt() async throws {
        let c = try XCTUnwrap(try cases().first { ($0["zeroKey"] as? Bool) == true })
        try await session(true) { machine, tag, emitter in
            tag.answers["9071000000"] = self.hex(c["challenge"] as! String) + [0x91, 0xAF]
            for (id, apdu) in [("a1", "9071000000"), ("a2", "00A4040000"), ("a3", "90AF000020\(c["part2"] as! String)00"), ("a4", "9060000000")] {
                machine.relay(id: id, session: "S1", apdus: [apdu])
                for _ in 0..<30 { await Task.yield() }
            }
            XCTAssertEqual(tag.sent, ["9071000000", "00A4040000"])
            XCTAssertEqual(emitter.events.first { $0["id"] as? String == "a3" }?["refused"] as? String, "APDU_REFUSED")
            XCTAssertEqual(emitter.events.filter { $0["event"] as? String == "tagLost" }.count, 1)
        }
    }

    func testLrpChallengeRefusesTheNextPartTwo() async throws {
        try await session(true) { machine, tag, emitter in
            tag.answers["9071000000"] = [UInt8](repeating: 0x55, count: 17) + [0x91, 0xAF]
            for (id, apdu) in [("a1", "9071000000"), ("a2", "90AF000020\(String(repeating: "66", count: 32))00")] {
                machine.relay(id: id, session: "S1", apdus: [apdu])
                for _ in 0..<30 { await Task.yield() }
            }
            XCTAssertEqual(tag.sent, ["9071000000"])
            XCTAssertEqual(emitter.events.first { $0["id"] as? String == "a2" }?["refused"] as? String, "APDU_REFUSED")
        }
    }

    func testEveryFramesSequence() async throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("test/vectors/ev2-zero-key.json"))) as? [String: Any])
        let sequences = try XCTUnwrap(json["frames"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(sequences.count, 9)
        for sequence in sequences {
            let name = sequence["name"] as? String ?? ""
            let steps = try XCTUnwrap(sequence["steps"] as? [[String: Any]])
            // Steps with `batch` share the op of the step before them.
            var ops: [[[String: Any]]] = []
            for step in steps {
                if step["batch"] as? Bool == true, !ops.isEmpty { ops[ops.count - 1].append(step) } else { ops.append([step]) }
            }
            try await session(true) { machine, tag, emitter in
                var ended = false
                for (index, op) in ops.enumerated() {
                    if ended { XCTFail("\(name): steps after the session ended"); return }
                    tag.answers = [:]
                    for step in op { tag.answers[step["apdu"] as! String] = self.hex(step["response"] as! String) }
                    let before = tag.sent.count
                    machine.relay(id: "op\(index)", session: "S1", apdus: op.map { $0["apdu"] as! String })
                    for _ in 0..<30 { await Task.yield() }
                    let sent = Set(tag.sent[before...])
                    let event = emitter.events.first { $0["id"] as? String == "op\(index)" }
                    for step in op {
                        let apdu = step["apdu"] as! String
                        switch step["expect"] as? String {
                        case "challenge", "sent":
                            XCTAssertTrue(sent.contains(apdu), "\(name): \(apdu) should be sent")
                            XCTAssertNil(event?["refused"], name)
                        case "refused":
                            XCTAssertFalse(sent.contains(apdu), "\(name): \(apdu) must not be sent")
                            XCTAssertEqual(event?["refused"] as? String, "APDU_REFUSED", name)
                            XCTAssertEqual(emitter.events.filter { $0["event"] as? String == "tagLost" }.count, 1, name)
                            ended = true
                        case "skipped":
                            XCTAssertFalse(sent.contains(apdu), "\(name): \(apdu) must not be reached")
                        default: XCTFail("\(name): unknown expect")
                        }
                    }
                }
            }
        }
    }

    func testKeyedAuthIsAllowed() async throws {
        let r = try await run(zero: false)
        XCTAssertEqual(r.sent.count, 3)
        XCTAssertNil(r.apdu["refused"])
        XCTAssertEqual(r.lost, 0)
    }
}
