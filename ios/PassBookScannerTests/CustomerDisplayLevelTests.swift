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

    private let base: [String: Any] = [
        "v": 1, "ref": "r", "at": 1, "where": "Door", "band": ["headline": "Hi", "sub": NSNull()], "greet": NSNull(),
        "chips": [], "panel": NSNull(), "lines": [], "milestone": NSNull(), "test": false, "screen": "ok",
    ]
    private let level2: [String: Any] = [
        "liveCode": true, "partial": true, "direction": "in", "progress": ["n": 1, "goal": 2], "until": "Good until 1:07 PM",
        "glyph": "check", "mark": String(repeating: "a", count: 64), "route": "ahead", "lane": "3",
    ]

    private func send(_ view: [String: Any], level: Int?, extra: [String: Any] = [:]) throws -> [String: Any]? {
        var message: [String: Any] = ["status": "ready", "revision": 1, "view": view, "level": 2]
        message.merge(extra) { $1 }
        let data = try JSONSerialization.data(withJSONObject: message)
        guard let out = CustomerDisplayLevel.message(String(decoding: data, as: UTF8.self), level: level) else { return nil }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any])
    }

    func testLevel2PassesThroughUnchanged() throws {
        let raw = "{\"status\":\"ready\",\"revision\":1,\"view\":{\"screen\":\"hold\",\"liveCode\":true},\"future\":1}"
        XCTAssertEqual(CustomerDisplayLevel.message(raw, level: 2), raw)
        XCTAssertEqual(CustomerDisplayLevel.message(raw, level: 9), raw)
    }

    func testDowngradeStripsEachLevel2Field() throws {
        for key in level2.keys {
            var one = base
            one[key] = level2[key]
            if key == "partial" { one["glyph"] = "check" }
            let message = try XCTUnwrap(try send(one, level: nil))
            let result = try XCTUnwrap(message["view"] as? [String: Any])
            XCTAssertNil(result[key], key)
            XCTAssertEqual(result["screen"] as? String, "ok")
            XCTAssertEqual(result["ref"] as? String, "r")
            XCTAssertNil(message["level"])
        }
    }

    func testHoldReadsAsSeeDeskAndLevel1KeepsTheRest() throws {
        var hold = base
        hold["screen"] = "hold"
        hold["glyph"] = "hand-raised"
        hold["route"] = "back"
        let result = try XCTUnwrap(try XCTUnwrap(send(hold, level: 1))["view"] as? [String: Any])
        XCTAssertEqual(result["screen"] as? String, "see_desk")
        XCTAssertEqual(Set(result.keys), Set(base.keys))
        var review = base
        review["screen"] = "review"
        XCTAssertEqual(try XCTUnwrap(send(review, level: 1))["view"] as? NSDictionary, review as NSDictionary)
    }

    func testAnInvalidViewIsRemovedBelowLevel2() throws {
        var unknownKey = base
        unknownKey["future"] = "x"
        var unknownScreen = base
        unknownScreen["screen"] = "later"
        var holdLive = base
        holdLive["screen"] = "hold"
        holdLive["glyph"] = "hand-raised"
        holdLive["liveCode"] = true
        var wrongGlyph = base
        wrongGlyph["glyph"] = "desk"
        for (name, view) in ["unknown key": unknownKey, "unknown screen": unknownScreen, "liveCode on hold": holdLive, "glyph family": wrongGlyph] {
            let message = try XCTUnwrap(try send(view, level: 1), name)
            XCTAssertNil(message["view"], name)
            XCTAssertEqual(message["status"] as? String, "ready", name)
            XCTAssertNotNil(try send(view, level: 2)?["view"], name)
        }
    }

    func testInvalidBrandingOrSoundDropsTheMessage() throws {
        XCTAssertNil(try send(base, level: 2, extra: ["branding": ["name": ""]]))
        XCTAssertNil(try send(base, level: 1, extra: ["sound": "yes"]))
        XCTAssertNil(try send(base, level: 1, extra: ["branding": ["name": "A", "accent": NSNull(), "logoSha": NSNull(), "x": 1]]))
        XCTAssertNotNil(try send(base, level: 1, extra: ["branding": ["name": "A", "accent": "#00ff00", "logoSha": NSNull()], "sound": true]))
    }

    func testAHelloFromTheDocumentBeingLeftIsIgnored() {
        var state = DisplayHelloState()
        state.started()
        state.didCommit()
        state.hello("{\"level\":2}")
        XCTAssertEqual(state.level, 2)
        state.started()
        state.hello("{\"level\":2}")
        XCTAssertNil(state.level, "the old document's hello arrives after the next navigation started")
        state.didCommit()
        XCTAssertNil(state.level)
        state.hello("{\"level\":1}")
        XCTAssertEqual(state.level, 1)
        state.started()
        state.didCommit()
        XCTAssertNil(state.level, "a new document says nothing until it says hello")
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
        XCTAssertNil(message["view"], "a view with an unknown key is removed below level 2, never kept")
        XCTAssertEqual(CustomerDisplayLevel.message(raw, level: 2), raw)
        XCTAssertNil(CustomerDisplayLevel.message("{\"status\":\"nope\",\"revision\":1}", level: 1))
        XCTAssertNil(CustomerDisplayLevel.message("not json", level: 2))
    }
}
