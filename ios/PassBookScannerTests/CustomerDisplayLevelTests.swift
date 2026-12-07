import XCTest
@testable import PassBookScanner

/// Every case in `test/vectors/customer-display-level2.json`, the file the Android shell answers too, plus field-by-field checks.
final class CustomerDisplayLevelTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/customer-display-level2.json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func object(_ json: String?) throws -> NSDictionary? {
        guard let json else { return nil }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? NSDictionary)
    }

    func testEveryMessageVector() throws {
        let file = try vectors()
        XCTAssertEqual(file["maxBytes"] as? Int, CustomerDisplayLevel.maxBytes)
        let cases = try XCTUnwrap(file["messages"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 30)
        for c in cases {
            let name = c["name"] as? String ?? ""
            let level = c["level"] as? Int
            let actual = try object(CustomerDisplayLevel.message(try XCTUnwrap(c["input"] as? String), level: level))
            if c["expected"] is NSNull {
                XCTAssertNil(actual, name)
            } else {
                XCTAssertEqual(actual, c["expected"] as? NSDictionary, name)
            }
        }
    }

    func testEveryHelloVector() throws {
        let hellos = try XCTUnwrap(try vectors()["hellos"] as? [[String: Any]])
        XCTAssertGreaterThan(hellos.count, 8)
        for h in hellos {
            let input = try XCTUnwrap(h["input"] as? String)
            XCTAssertEqual(CustomerDisplayLevel.level(fromHello: input), h["level"] as? Int, input)
        }
    }

    private let view: [String: Any] = [
        "v": 1, "screen": "ok", "ref": "r", "band": ["headline": "Hi", "sub": NSNull()],
        "liveCode": true, "partial": true, "direction": "in", "progress": ["n": 1, "goal": 2], "until": "Good until 1:07 PM",
        "glyph": "check", "mark": String(repeating: "a", count: 64), "route": "ahead", "lane": "3",
    ]

    private func send(_ view: [String: Any], level: Int?) throws -> [String: Any] {
        let data = try JSONSerialization.data(withJSONObject: ["status": "ready", "revision": 1, "view": view, "level": 2])
        let out = try XCTUnwrap(CustomerDisplayLevel.message(String(decoding: data, as: UTF8.self), level: level))
        let message = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any])
        return message
    }

    func testLevel2PassesThroughUnchanged() throws {
        let raw = "{\"status\":\"ready\",\"revision\":1,\"view\":{\"screen\":\"hold\",\"liveCode\":true},\"future\":1}"
        XCTAssertEqual(CustomerDisplayLevel.message(raw, level: 2), raw)
        XCTAssertEqual(CustomerDisplayLevel.message(raw, level: 9), raw)
    }

    func testDowngradeStripsEachLevel2Field() throws {
        for key in ["liveCode", "partial", "direction", "progress", "until", "glyph", "mark", "route", "lane"] {
            var one: [String: Any] = ["screen": "ok", "ref": "r"]
            one[key] = view[key]
            let message = try send(one, level: nil)
            let result = try XCTUnwrap(message["view"] as? [String: Any])
            XCTAssertNil(result[key], key)
            XCTAssertEqual(result["screen"] as? String, "ok")
            XCTAssertEqual(result["ref"] as? String, "r")
            XCTAssertNil(message["level"])
        }
    }

    func testHoldReadsAsSeeDeskAndLevel1KeepsTheRest() throws {
        var hold = view
        hold["screen"] = "hold"
        let result = try XCTUnwrap(try send(hold, level: 1)["view"] as? [String: Any])
        XCTAssertEqual(result["screen"] as? String, "see_desk")
        XCTAssertEqual(Set(result.keys), ["v", "screen", "ref", "band"])
        XCTAssertEqual(try send(["screen": "review"], level: 1)["view"] as? NSDictionary, ["screen": "review"])
    }

    func testSizeCapCountsBytes() {
        let head = "{\"status\":\"ready\",\"revision\":1,\"f\":\""
        let tail = "\"}"
        let room = CustomerDisplayLevel.maxBytes - head.utf8.count - tail.utf8.count
        XCTAssertNotNil(CustomerDisplayLevel.message(head + String(repeating: "x", count: room) + tail, level: 2))
        XCTAssertNil(CustomerDisplayLevel.message(head + String(repeating: "x", count: room + 1) + tail, level: 2))
        XCTAssertNil(CustomerDisplayLevel.message(head + String(repeating: "é", count: room / 2 + 1) + tail, level: 2))
        XCTAssertNil(CustomerDisplayLevel.message(head + String(repeating: "x", count: room + 1) + tail, level: 1))
    }

    func testUnknownFieldsNeverFailTheMessage() throws {
        let raw = "{\"status\":\"ready\",\"revision\":1,\"surprise\":{\"a\":[1,2]},\"view\":{\"screen\":\"ok\",\"surprise\":true,\"liveCode\":true}}"
        let message = try XCTUnwrap(try object(CustomerDisplayLevel.message(raw, level: 1)))
        XCTAssertNotNil(message["surprise"])
        XCTAssertEqual(message["view"] as? NSDictionary, ["screen": "ok", "surprise": true])
        XCTAssertNil(CustomerDisplayLevel.message("{\"status\":\"nope\",\"revision\":1}", level: 1))
        XCTAssertNil(CustomerDisplayLevel.message("not json", level: 2))
    }
}
