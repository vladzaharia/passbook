import XCTest
@testable import PassBookScanner

@MainActor
final class FakeScreen: BrightnessScreen {
    var level: Double { didSet { writes.append(level) } }
    var isBuiltIn = true
    private(set) var writes: [Double] = []
    init(_ level: Double) { self.level = level }
    var identity: AnyObject { self }
}

final class FakeBrightnessStore: BrightnessRecordStoring {
    var record: BrightnessRecord? { didSet { saves += 1 } }
    private(set) var saves = 0
}

@MainActor
final class FakeTicker: BrightnessTicking {
    private var tick: (@MainActor () -> Void)?
    private(set) var starts = 0
    var running: Bool { tick != nil }
    func start(_ tick: @escaping @MainActor () -> Void) { starts += 1; self.tick = tick }
    func stop() { tick = nil }
    func fire() { tick?() }
}

@MainActor
final class FakeDelayer: BrightnessDelaying {
    private var work: (@MainActor () -> Void)?
    private(set) var lastDelay: TimeInterval?
    var pending: Bool { work != nil }
    func after(_ seconds: TimeInterval, _ work: @escaping @MainActor () -> Void) { lastDelay = seconds; self.work = work }
    func cancel() { work = nil }
    func fire() { let run = work; work = nil; run?() }
}

/// A controller on fakes, with a hand-turned clock.
@MainActor
final class BrightnessRig {
    let screen = FakeScreen(0.6)
    let store = FakeBrightnessStore()
    let ticker = FakeTicker()
    let delayer = FakeDelayer()
    var clock: TimeInterval = 100
    var allowed = true
    var reduceMotion = false
    var hasWindow = true
    var builtIn: Bool { get { screen.isBuiltIn } set { screen.isBuiltIn = newValue } }
    private(set) var controller: BrightnessController!

    init(active: Bool = true) {
        controller = BrightnessController(
            screen: { [unowned self] in hasWindow ? screen : nil }, store: store, ticker: ticker, delayer: delayer,
            now: { [unowned self] in clock }, reduceMotion: { [unowned self] in reduceMotion },
            allowed: { [unowned self] in allowed }, active: active)
    }

    func request(_ level: Double?, _ ramp: Int = 0) -> BrightnessRequest { BrightnessRequest(level: level, rampMs: ramp) }
    func advance(_ seconds: TimeInterval) { clock += seconds; ticker.fire() }
}
