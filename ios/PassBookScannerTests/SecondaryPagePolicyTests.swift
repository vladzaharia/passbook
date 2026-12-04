import XCTest
@testable import PassBookScanner

final class SecondaryPageGateTests: XCTestCase {
    private func update(_ property: String, _ value: String = "1") -> SecondaryPageGate.Update {
        .init(property: property, value: value, message: "{}")
    }

    func testPostsAreDroppedUntilThePageFinishesLoading() {
        var gate = SecondaryPageGate()
        XCTAssertFalse(gate.admitsPost)
        gate.started()
        XCTAssertFalse(gate.admitsPost)
        _ = gate.finished()
        XCTAssertTrue(gate.admitsPost)
        gate.started()
        XCTAssertFalse(gate.admitsPost, "a new navigation closes the gate again")
    }

    func testLegacyUpdatesWaitForTheLoadAndTheLatestOfEachWins() {
        var gate = SecondaryPageGate()
        XCTAssertNil(gate.relay(update("branding", "a")))
        XCTAssertNil(gate.relay(update("status", "x")))
        XCTAssertNil(gate.relay(update("status", "y")))
        XCTAssertEqual(gate.finished().map(\.value), ["y", "a"], "status first, latest only")
        XCTAssertEqual(gate.relay(update("status", "z"))?.value, "z", "once loaded they run at once")
        XCTAssertTrue(gate.finished().isEmpty)
    }

    func testUnknownPropertiesAreIgnored() {
        var gate = SecondaryPageGate()
        _ = gate.finished()
        XCTAssertNil(gate.relay(update("innerHTML")))
    }
}

final class ReloadBudgetTests: XCTestCase {
    func testAllowsThreeReloadsAMinuteThenRefuses() {
        var budget = ReloadBudget()
        let start = Date(timeIntervalSince1970: 1_000)
        XCTAssertTrue(budget.allow(at: start))
        XCTAssertTrue(budget.allow(at: start.addingTimeInterval(5)))
        XCTAssertTrue(budget.allow(at: start.addingTimeInterval(10)))
        XCTAssertFalse(budget.allow(at: start.addingTimeInterval(30)))
        XCTAssertFalse(budget.allow(at: start.addingTimeInterval(59)))
        XCTAssertTrue(budget.allow(at: start.addingTimeInterval(61)), "the oldest reload has aged out")
    }
}

final class SecondaryPagePolicyTests: XCTestCase {
    private func allows(_ string: String, mainFrame: Bool = true) -> Bool {
        SecondaryPagePolicy.allows(URL(string: string), isMainFrame: mainFrame, debugOrigin: nil)
    }

    func testTheRolePageIsAllowed() {
        XCTAssertTrue(allows("https://passbook.mobile/scan?display-role=customer&region=external"))
    }

    func testOtherPathsAndMissingRoleAreRefused() {
        XCTAssertFalse(allows("https://passbook.mobile/admin?display-role=customer"))
        XCTAssertFalse(allows("https://passbook.mobile/scan/other?display-role=customer"))
        XCTAssertFalse(allows("https://passbook.mobile/scan"))
        XCTAssertFalse(allows("https://passbook.mobile/scan?display-role="))
        XCTAssertFalse(allows("https://passbook.mobile/login"))
    }

    func testOtherOriginsAndRedirectsAreRefused() {
        XCTAssertFalse(allows("https://wallet.plrs.im/scan?display-role=customer"), "the redirect host: the role URL is already canonical")
        XCTAssertFalse(allows("https://evil.example/scan?display-role=customer"))
        XCTAssertFalse(allows("http://passbook.mobile/scan?display-role=customer"))
        XCTAssertFalse(allows("https://user@passbook.mobile/scan?display-role=customer"))
        XCTAssertFalse(allows("https://id.plrs.im/scan?display-role=customer"))
    }

    func testSubframesAndNewWindowsAreRefused() {
        XCTAssertFalse(allows("https://passbook.mobile/scan?display-role=customer", mainFrame: false), "no target frame: window.open and _blank")
        XCTAssertFalse(allows("https://challenges.cloudflare.com/x", mainFrame: false))
    }

    func testNoURLIsRefused() {
        XCTAssertFalse(SecondaryPagePolicy.allows(nil, isMainFrame: true, debugOrigin: nil))
    }
}
