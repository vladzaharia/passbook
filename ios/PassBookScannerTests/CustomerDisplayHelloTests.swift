import JavaScriptCore
import XCTest
@testable import PassBookScanner

/// The page's call shape (`typeof PassBookCustomerDisplay.hello === 'function'`, then `hello({features, level})`),
/// run against the injected script in JavaScriptCore, and what the shell does with what it posts.
@MainActor
final class CustomerDisplayHelloTests: XCTestCase {
    private func context(posts: @escaping (String) -> Void) throws -> JSContext {
        let js = try XCTUnwrap(JSContext())
        let post: @convention(block) (String) -> Void = posts
        js.evaluateScript("var window = globalThis; window.webkit = {messageHandlers: {passbookDisplayHello: {}}};")
        js.evaluateScript("window.webkit.messageHandlers.passbookDisplayHello")?.setObject(post, forKeyedSubscript: "postMessage" as NSString)
        js.evaluateScript(CustomerDisplayModel.bridgeScript)
        XCTAssertNil(js.exception?.toString())
        return js
    }

    private let pageCall = """
        (v) => { const d = window.PassBookCustomerDisplay; if (typeof d?.hello === 'function') { try { d.hello(v); } catch (e) {} } }
        """

    func testTheGuardSeesAFunctionAndBothValuesArePosted() throws {
        var posted: [String] = []
        let js = try context { posted.append($0) }
        XCTAssertEqual(js.evaluateScript("typeof window.PassBookCustomerDisplay.hello")?.toString(), "function")
        let call = try XCTUnwrap(js.evaluateScript(pageCall))
        call.call(withArguments: [["features": [], "level": 1]])
        call.call(withArguments: [["features": ["customerView"], "level": 2]])
        XCTAssertEqual(posted.count, 2)
        XCTAssertEqual(CustomerDisplayLevel.level(fromHello: posted[0]), 1)
        XCTAssertEqual(CustomerDisplayLevel.level(fromHello: posted[1]), 2)
        XCTAssertTrue(posted[1].contains("\"customerView\""))
    }

    func testNoHelloIsLevelOneAndNavigationResetsIt() throws {
        var posted: [String] = []
        let js = try context { posted.append($0) }
        var state = DisplayHelloState()
        state.started()
        state.didCommit()
        XCTAssertNil(state.level, "a page that never says hello is level 1")
        let sent = try XCTUnwrap(CustomerDisplayLevel.message("{\"status\":\"ready\",\"revision\":1,\"level\":2}", level: state.level))
        XCTAssertNil((try JSONSerialization.jsonObject(with: Data(sent.utf8)) as? [String: Any])?["level"], "level 1 pages get no level")
        try XCTUnwrap(js.evaluateScript(pageCall)).call(withArguments: [["features": ["customerView"], "level": 2]])
        state.hello(try XCTUnwrap(posted.first))
        XCTAssertEqual(state.level, 2)
        state.started()
        XCTAssertNil(state.level, "the next navigation forgets the level")
        state.didCommit()
        XCTAssertNil(state.level)
    }

    func testAHelloThatThrowsOrHasNoHandlerNeverReachesThePage() throws {
        let js = try XCTUnwrap(JSContext())
        js.evaluateScript("var window = globalThis;")
        js.evaluateScript(CustomerDisplayModel.bridgeScript)
        js.evaluateScript("window.PassBookCustomerDisplay.hello({features: [], level: 1})")
        XCTAssertNil(js.exception, "without a message handler hello is silent")
    }
}
