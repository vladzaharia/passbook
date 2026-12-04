import XCTest
@testable import PassBookScanner

@MainActor
final class BlankWaiterTests: XCTestCase {
    /// Timers the test fires by hand, so nothing waits on the clock.
    private final class Timers: @unchecked Sendable {
        private var gates: [CheckedContinuation<Void, Never>] = []
        func sleep(_ ns: UInt64) async { await withCheckedContinuation { gates.append($0) } }
        var count: Int { gates.count }
        func fire(_ index: Int) { gates[index].resume() }
    }

    private func settle() async { for _ in 0..<20 { await Task.yield() } }

    func testAStaleTimerCannotEndALaterWait() async {
        let timers = Timers()
        let waiter = BlankWaiter(sleep: { await timers.sleep($0) })
        let first = Task { @MainActor in await waiter.wait(grace: 1) {} }
        await settle()
        waiter.finish()  // about:blank committed
        await first.value
        var secondDone = false
        let second = Task { @MainActor in await waiter.wait(grace: 1) {}; secondDone = true }
        await settle()
        XCTAssertEqual(timers.count, 2)
        timers.fire(0)  // the first wait's timer, late
        await settle()
        XCTAssertFalse(secondDone)
        XCTAssertTrue(waiter.isWaiting)
        timers.fire(1)  // its own timeout
        await second.value
        XCTAssertTrue(secondDone)
        XCTAssertFalse(waiter.isWaiting)
    }

    func testTheCommitEndsTheWaitWithoutItsTimer() async {
        let waiter = BlankWaiter(sleep: { _ in await Task.yield() })
        let task = Task { @MainActor in await waiter.wait(grace: 1) {} }
        await settle()
        waiter.finish()
        await task.value
        XCTAssertFalse(waiter.isWaiting)
    }

    func testASecondWaitResumesTheFirstInsteadOfLeakingIt() async {
        var firstDone = false
        let timers = Timers()
        let w2 = BlankWaiter(sleep: { await timers.sleep($0) })
        let a = Task { @MainActor in await w2.wait(grace: 1) {}; firstDone = true }
        await settle()
        var secondDone = false
        let b = Task { @MainActor in await w2.wait(grace: 1) {}; secondDone = true }
        await settle()
        XCTAssertTrue(firstDone)
        XCTAssertFalse(secondDone)
        XCTAssertTrue(w2.isWaiting)
        w2.finish()
        await a.value
        await b.value
        XCTAssertTrue(secondDone)
        XCTAssertFalse(w2.isWaiting)
    }
}
