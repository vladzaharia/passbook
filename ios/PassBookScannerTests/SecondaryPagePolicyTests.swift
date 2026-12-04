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
