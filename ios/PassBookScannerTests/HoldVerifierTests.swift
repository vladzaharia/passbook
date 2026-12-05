import XCTest
@testable import PassBookScanner

/// A hold source for the machine tests: answers whatever id and UID it is asked for, as the settable document.
@MainActor
final class StubHolds: HoldFetching {
    var intent: ReaderIntent = .write
    var lock: TagLock = .none
    var ttl = 60_000
    var purpose: HoldPurpose?
    var bind: HoldBind?
    var uid: String?
    var missing = false
    private(set) var fetched: [String] = []
    private let now: () -> Int

    init(now: @escaping () -> Int) { self.now = now }

    func fetch(id: String, uid: String) async -> TagHoldDoc? {
        fetched.append(id)
        if missing { return nil }
        return TagHoldDoc(id: id, intent: intent, uid: self.uid ?? uid, lock: lock, expiresAt: now() + ttl, purpose: purpose, bind: bind)
    }
}

@MainActor
final class HoldVerifierTests: XCTestCase {
    private let holdId = "01934e2a-7b3c-7d4e-8f50-123456789abc"
    private let uid = "04A1B2C3D4E580"

    // MARK: vectors

    private func cases() throws -> [[String: Any]] {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("test/vectors/tag-hold.json"))
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(file["cases"] as? [[String: Any]])
    }

    func testSharedHoldVectors() throws {
        let all = try cases()
        XCTAssertGreaterThanOrEqual(all.count, 35)
        for c in all {
            let name = c["name"] as? String ?? ""
            let want = try XCTUnwrap(c["want"] as? [String: Any])
            let expect = try XCTUnwrap(c["expect"] as? [String: Any])
            let intent = try XCTUnwrap(ReaderIntent(rawValue: want["intent"] as! String))
            guard let doc = TagHoldCheck.parse(c["hold"] ?? c["body"]) else {
                XCTAssertEqual(expect["ok"] as? Bool, false, name)
                XCTAssertEqual(expect["code"] as? String, "HOLD_UNVERIFIED", name)
                continue
            }
            let result = TagHoldCheck.verify(doc, id: want["id"] as! String, intent: intent, uid: want["uid"] as! String, nowMs: c["now"] as! Int)
            switch result {
            case .failure(let refusal):
                XCTAssertEqual(expect["ok"] as? Bool, false, name)
                XCTAssertEqual(expect["code"] as? String, refusal.rawValue, name)
            case .success(let verdict):
                XCTAssertEqual(expect["ok"] as? Bool, true, name)
                XCTAssertEqual(expect["lock"] as? String, verdict.lock.rawValue, name)
                XCTAssertEqual(expect["expiresAt"] as? Int, verdict.expiresAt, name)
                XCTAssertEqual(expect["purpose"] as? String, verdict.purpose?.rawValue, name)
                let bind = expect["bind"] as? [String: Any]
                XCTAssertEqual(bind?["challenge"] as? String, verdict.bind?.challenge, name)
                XCTAssertEqual(bind?["part2Sha256"] as? String, verdict.bind?.part2Sha256, name)
            }
        }
    }

    // MARK: fetcher

    private func cookie(host: String = "scan.hold.test") -> HTTPCookie {
        HTTPCookie(properties: [.name: URLModeReader.cookieName, .value: "tok", .domain: host, .path: "/", .secure: "TRUE"])!
    }

    private func fetcher(cookies: [HTTPCookie]? = nil, send: ((URLRequest) async -> (status: Int, redirected: Bool, contentType: String?, body: Data)?)? = nil) -> HoldFetcher {
        var f = HoldFetcher(origin: { URL(string: "https://scan.hold.test")! }, cookies: { cookies ?? [self.cookie()] })
        if let send { f.send = send }
        return f
    }

    private func body(_ patch: [String: Any] = [:]) -> Data {
        var doc: [String: Any] = ["id": holdId, "intent": "write", "uid": uid, "lock": "none", "expiresAt": 1_100_000, "state": "started"]
        for (k, v) in patch { doc[k] = v }
        return try! JSONSerialization.data(withJSONObject: doc)
    }

    func testFetchSendsTheDeviceCookieAndUidToTheHoldPath() async {
        var sent: URLRequest?
        let f = fetcher { sent = $0; return (200, false, "application/json", self.body()) }
        let doc = await f.fetch(id: holdId, uid: uid)
        XCTAssertEqual(doc?.id, holdId)
        XCTAssertEqual(sent?.url?.absoluteString, "https://scan.hold.test/api/v1/scan/tags/writes/\(holdId)/hold")
        XCTAssertEqual(sent?.value(forHTTPHeaderField: "x-tag-uid"), uid)
        XCTAssertEqual(sent?.value(forHTTPHeaderField: "Cookie"), "\(URLModeReader.cookieName)=tok")
        XCTAssertEqual(sent?.httpMethod, "GET")
        XCTAssertFalse(sent?.httpShouldHandleCookies ?? true)
    }

    func testFetchFailsClosed() async {
        let ok = body()
        let cases: [(String, HoldFetcher)] = [
            ("404", fetcher { _ in (404, false, nil, Data()) }),
            ("500", fetcher { _ in (500, false, nil, ok) }),
            ("302", fetcher { _ in (302, false, nil, ok) }),
            ("redirected", fetcher { _ in (200, true, nil, ok) }),
            ("network", fetcher { _ in nil }),
            ("not json", fetcher { _ in (200, false, nil, Data("nope".utf8)) }),
            ("extra key", fetcher { _ in (200, false, nil, self.body(["extra": 1])) }),
            ("state", fetcher { _ in (200, false, nil, self.body(["state": "done"])) }),
            ("bool expiry", fetcher { _ in (200, false, nil, Data(#"{"id":"x","intent":"write","uid":"04A1B2C3D4E580","lock":"none","expiresAt":true,"state":"started"}"#.utf8)) }),
            ("no cookie", fetcher(cookies: []) { _ in (200, false, nil, ok) }),
            ("other host cookie", fetcher(cookies: [cookie(host: "evil.test")]) { _ in (200, false, nil, ok) }),
        ]
        for (name, f) in cases {
            let doc = await f.fetch(id: holdId, uid: uid)
            XCTAssertNil(doc, name)
        }
    }

    func testFetchRefusesAnIdThatIsNotAUuidV7AndABadUid() async {
        var calls = 0
        let f = fetcher { _ in calls += 1; return (200, false, nil, self.body()) }
        for bad in ["h1", "../x", "\(holdId)/..", "01934e2a-7b3c-4d4e-8f50-123456789abc"] {
            let doc = await f.fetch(id: bad, uid: uid)
            XCTAssertNil(doc, bad)
        }
        let doc = await f.fetch(id: holdId, uid: "04A1")
        XCTAssertNil(doc)
        XCTAssertEqual(calls, 0)
    }
}
