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

    /// A canonical form that keeps a JSON boolean apart from the numbers 0 and 1, which NSDictionary equality does not.
    private func canon(_ value: Any?) -> String {
        switch value {
        case let dict as [String: Any]: return "{" + dict.keys.sorted().map { "\($0):\(canon(dict[$0]))" }.joined(separator: ",") + "}"
        case let list as [Any]: return "[" + list.map { canon($0) }.joined(separator: ",") + "]"
        case let number as NSNumber:
            return CFGetTypeID(number) == CFBooleanGetTypeID() ? "bool:\(number.boolValue)" : "num:\(number)"
        case let string as String: return "str:\(string)"
        default: return "null"
        }
    }

    func testEveryMessageVector() throws {
        let file = try vectors()
        XCTAssertEqual(file["maxBytes"] as? Int, CustomerDisplayLevel.maxBytes)
        XCTAssertEqual(file["maxHelloBytes"] as? Int, CustomerDisplayLevel.maxHelloBytes)
        let cases = try XCTUnwrap(file["messages"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 30)
        for c in cases {
            let name = c["name"] as? String ?? ""
            let level = c["level"] as? Int
            let actual = try object(CustomerDisplayLevel.message(try XCTUnwrap(c["input"] as? String), level: level))
            if c["expected"] is NSNull {
                XCTAssertNil(actual, name)
            } else {
                XCTAssertEqual(canon(actual), canon(c["expected"]), name)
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

    func testADisplayThatIsNotAnObjectDropsTheMessage() throws {
        for name in ["null display drops the message", "string display drops the message", "array display drops the message"] {
            let v = try vector(name)
            XCTAssertNil(CustomerDisplayLevel.message(v.input, level: v.level), name)
        }
        for name in ["valid display passes at level 1", "display with unreadable fields passes at level 1"] {
            let v = try vector(name)
            XCTAssertNotNil(try object(CustomerDisplayLevel.message(v.input, level: v.level))?["display"], name)
        }
    }

    func testAHelloReadsAFloatLevelAndRefusesAnOversizedOne() {
        XCTAssertEqual(CustomerDisplayLevel.level(fromHello: "{\"level\":2.0}"), 2)
        let big = "{\"level\":2,\"pad\":\"\(String(repeating: "x", count: 1024))\"}"
        XCTAssertNil(CustomerDisplayLevel.level(fromHello: big))
    }

    func testTheIconListEqualsTheVectors() throws {
        let icons = try XCTUnwrap(try vectors()["icons"] as? [String])
        XCTAssertGreaterThan(icons.count, 30)
        XCTAssertEqual(Set(icons), CustomerDisplayLevel.icons)
        XCTAssertEqual(icons.count, CustomerDisplayLevel.icons.count)
    }

    /// A lone surrogate escape goes through JSON.parse, JSON.stringify and JSONSerialization. Swift strings hold no lone surrogate.
    func testLoneSurrogatesRoundTripThroughTheNormalizer() throws {
        for escape in ["\\ud800", "\\udc00", "\\ud83d"] {
            let parsed = CustomerDisplayLevel.parseObject("{\"a\":\"x\(escape)y\",\"b\":1}")
            let a = try XCTUnwrap(parsed?["a"] as? String, escape)
            XCTAssertEqual(parsed?["b"] as? Int, 1, escape)
            XCTAssertTrue(a.hasPrefix("x") && a.hasSuffix("y"), escape)
            XCTAssertEqual(a.unicodeScalars.count, 3, escape)
        }
        XCTAssertEqual(CustomerDisplayLevel.parseObject("{\"a\":\"\\ud83d\\ude00\"}")?["a"] as? String, "\u{1F600}")
    }

    func testDepthIsCountedAsAndroidDoes() {
        func nested(_ arrays: Int, _ leaf: String) -> String {
            "{\"x\":" + String(repeating: "[", count: arrays) + leaf + String(repeating: "]", count: arrays) + "}"
        }
        XCTAssertNotNil(CustomerDisplayLevel.parseObject(nested(64, "")))
        XCTAssertNil(CustomerDisplayLevel.parseObject(nested(65, "")))
        XCTAssertNotNil(CustomerDisplayLevel.parseObject(nested(63, "1")))
        XCTAssertNil(CustomerDisplayLevel.parseObject(nested(64, "1")))
        XCTAssertNotNil(CustomerDisplayLevel.parseObject("{\"k\":\"" + String(repeating: "[", count: 200) + "\\\"[\"}"), "brackets in strings do not count")
    }

    private func vector(_ name: String) throws -> (input: String, level: Int?, expected: Any) {
        let cases = try XCTUnwrap(try vectors()["messages"] as? [[String: Any]])
        let c = try XCTUnwrap(cases.first { $0["name"] as? String == name }, name)
        return (try XCTUnwrap(c["input"] as? String), c["level"] as? Int, c["expected"] as Any)
    }

    func testAnIconOrShapeThatFailsRemovesTheViewAtLevel1() throws {
        let cases = try XCTUnwrap(try vectors()["messages"] as? [[String: Any]])
        let names = cases.compactMap { $0["name"] as? String }.filter { $0.hasSuffix("level 1 drops the view") }
        XCTAssertGreaterThanOrEqual(names.count, 15)
        for name in names {
            let v = try vector(name)
            let out = try XCTUnwrap(try object(CustomerDisplayLevel.message(v.input, level: v.level)), name)
            XCTAssertNil(out["view"], name)
            XCTAssertEqual(out["status"] as? String, "accepted", name)
        }
        let valid = try vector("valid chips, panel rows and lines pass at level 1")
        XCTAssertNotNil(try object(CustomerDisplayLevel.message(valid.input, level: 1))?["view"])
    }

    func testAnUnknownScreenIsRemovedAtLevel1AndPassedAtLevel2() throws {
        let one = try vector("unknown screen drops the view at level 1")
        XCTAssertNil(try object(CustomerDisplayLevel.message(one.input, level: 1))?["view"])
        let two = try vector("unknown screen passes through at level 2")
        XCTAssertEqual(CustomerDisplayLevel.message(two.input, level: 2), two.input)
    }

    func testLiveCodeOnHoldPassesAtLevel2() throws {
        let v = try vector("liveCode on hold passes through at level 2")
        XCTAssertEqual(CustomerDisplayLevel.message(v.input, level: 2), v.input)
        let down = try vector("liveCode on hold is an invalid view at level 1")
        XCTAssertNil(try object(CustomerDisplayLevel.message(down.input, level: 1))?["view"])
    }

    func testANullViewIsKeptAtLevel1() throws {
        let v = try vector("null view is idle")
        let out = try XCTUnwrap(try object(CustomerDisplayLevel.message(v.input, level: 1)))
        XCTAssertTrue(out["view"] is NSNull)
    }

    func testAHelloWithNoLevelIsLevel1() throws {
        XCTAssertNil(CustomerDisplayLevel.level(fromHello: "{\"features\":[\"customerView\"]}"))
        XCTAssertNil(CustomerDisplayLevel.level(fromHello: "{}"))
        let v = try vector("ok, no level downgrades")
        XCTAssertNil(try object(CustomerDisplayLevel.message(v.input, level: nil))?["level"])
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
