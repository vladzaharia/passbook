import Foundation

/// The backlight of one screen, as the controller sees it. UIKit's adapter is in `BrightnessHandler.swift`.
@MainActor
protocol BrightnessScreen: AnyObject {
    /// The screen object itself: two adapters for one screen compare equal.
    var identity: AnyObject { get }
    var level: Double { get set }
    var isBuiltIn: Bool { get }
}

/// What the shell persisted before its first write, so a crash cannot leave a page-set level behind.
struct BrightnessRecord: Codable, Equatable {
    var original: Double
    var lastWritten: Double
}

protocol BrightnessRecordStoring: AnyObject {
    var record: BrightnessRecord? { get set }
}

/// Fires `tick` repeatedly until stopped (30 Hz in the app, by hand in tests).
@MainActor
protocol BrightnessTicking: AnyObject {
    func start(_ tick: @escaping @MainActor () -> Void)
    func stop()
}

/// One `brightness` op after the shell's own input checks.
struct BrightnessRequest: Equatable {
    var level: Double?
    var rampMs: Int

    enum Parsed: Equatable {
        case request(BrightnessRequest)
        case unsupported
    }

    private static let keys: Set<String> = ["version", "op", "id", "level", "rampMs"]

    /// Not trusted: a non-number, NaN, non-integer `rampMs` or unknown key is `unsupported`. A valid level clamps
    /// to `[BRIGHTNESS_MIN, 1]`, `rampMs` to `[0, 5000]`. `level` must be present; `null` hands the backlight back.
    static func parse(_ body: [String: Any]) -> Parsed {
        guard Set(body.keys).isSubset(of: keys), let rawLevel = body["level"] else { return .unsupported }
        var level: Double?
        if !(rawLevel is NSNull) {
            guard let value = number(rawLevel), value.isFinite else { return .unsupported }
            level = min(1, max(BrightnessController.minimum, value))
        }
        var ramp = 0
        if let rawRamp = body["rampMs"] {
            guard let value = number(rawRamp), value.isFinite, value == value.rounded() else { return .unsupported }
            ramp = Int(min(5000, max(0, value)))
        }
        return .request(BrightnessRequest(level: level, rampMs: ramp))
    }

    private static func number(_ value: Any) -> Double? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        return number.doubleValue
    }
}

/// The page-owned backlight (G15). Pure: no UIKit, no clock of its own, so every rule is unit tested.
/// It writes the screen only on the profile's say-so (`allowed`, re-checked on every op and ramp tick),
/// captures the original before its first write and puts it back at every cancel point.
@MainActor
final class BrightnessController {
    /// `BRIGHTNESS_MIN` in `native-shell.ts`.
    nonisolated static let minimum = 0.05
    /// At most 30 writes a second.
    nonisolated static let step: TimeInterval = 1.0 / 30

    enum Outcome: Equatable { case ok, unsupported }

    private struct Ramp {
        var from: Double
        var to: Double
        var started: TimeInterval
        var duration: TimeInterval
        /// A `level: null` ramp: at the end the original is back and nothing is overridden.
        var releases: Bool
    }

    private let screen: () -> BrightnessScreen?
    private let store: BrightnessRecordStoring
    private let ticker: BrightnessTicking
    private let now: () -> TimeInterval
    private let reduceMotion: () -> Bool
    private let allowed: () -> Bool

    private(set) var record: BrightnessRecord?
    /// What the page last asked for. Kept across a resign so the return applies it.
    private(set) var requested: BrightnessRequest?
    private var ramp: Ramp?
    private var tracked: BrightnessScreen?
    private var lastWrite = -TimeInterval.infinity
    private(set) var active: Bool

    init(screen: @escaping () -> BrightnessScreen?, store: BrightnessRecordStoring, ticker: BrightnessTicking,
         now: @escaping () -> TimeInterval, reduceMotion: @escaping () -> Bool, allowed: @escaping () -> Bool,
         active: Bool = true) {
        self.screen = screen
        self.store = store
        self.ticker = ticker
        self.now = now
        self.reduceMotion = reduceMotion
        self.allowed = allowed
        self.active = active
        record = store.record
    }

    /// An op. The latest wins: a running ramp stops and the new one starts from the level on the screen now.
    func apply(_ request: BrightnessRequest, foreground: Bool = true) -> Outcome {
        cancelRamp()
        guard allowed() else { restore(forget: true); return .ok }
        guard let current = screen() else { requested = request; return .ok }  // no window yet: not a refusal
        guard current.isBuiltIn else { requested = nil; return .unsupported }
        requested = request
        guard active, foreground else { return .ok }  // applied on the return to the foreground
        start(request, on: current)
        return .ok
    }

    /// Launch: a record left by a killed process. Put the original back only while the screen still reads what
    /// this shell wrote; if the user or system moved it since, the record is stale and is dropped.
    func restoreAtLaunch(on screen: BrightnessScreen?) {
        guard let stored = store.record else { return }
        if let screen, abs(screen.level - stored.lastWritten) < 0.01 { screen.level = stored.original }
        record = nil
        store.record = nil
    }

    /// Cancel the ramp and put the original back. `forget` also drops what the page asked for.
    func restore(forget: Bool) {
        cancelRamp()
        if let record, let target = tracked ?? screen() { target.level = record.original }
        record = nil
        store.record = nil
        if forget { requested = nil; tracked = nil }
    }

    func willResignActive() {
        active = false
        restore(forget: false)
    }

    func didBecomeActive() {
        active = true
        // Anything still recorded is from before the break: capture again rather than trust it.
        record = nil
        store.record = nil
        guard allowed(), let request = requested, let current = screen(), current.isBuiltIn else { return }
        start(request, on: current)
    }

    /// The scene moved to another screen (or lost it): put the original back on the one we wrote.
    func screenMayHaveChanged() {
        guard let old = tracked else { return }
        if let now = screen(), now.identity === old.identity { return }
        cancelRamp()
        if let record { old.level = record.original }
        record = nil
        store.record = nil
        tracked = nil
        guard allowed(), active, let request = requested, let current = screen(), current.isBuiltIn else { requested = nil; return }
        start(request, on: current)
    }

    // MARK: ramp

    private func start(_ request: BrightnessRequest, on current: BrightnessScreen) {
        tracked = current
        let target: Double
        let releases: Bool
        if let level = request.level {
            if record == nil {
                let original = current.level
                record = BrightnessRecord(original: original, lastWritten: original)
                store.record = record
            }
            target = level
            releases = false
        } else {
            guard let record else { requested = nil; return }  // nothing captured: nothing to hand back
            target = record.original
            releases = true
        }
        let instant = request.rampMs == 0 || reduceMotion()
        ramp = Ramp(from: current.level, to: target, started: now(), duration: instant ? 0 : Double(request.rampMs) / 1000,
                    releases: releases)
        if instant, now() - lastWrite >= Self.step {
            tick()  // alone on the wire: apply at once
        } else {
            ticker.start { [weak self] in self?.tick() }  // faster than the steps: the next tick takes the latest
        }
    }

    private func tick() {
        screenMayHaveChanged()
        guard allowed() else { restore(forget: true); return }
        guard let ramp, let target = tracked else { ticker.stop(); return }
        let progress = ramp.duration == 0 ? 1 : min(1, max(0, (now() - ramp.started) / ramp.duration))
        write(progress >= 1 ? ramp.to : ramp.from + (ramp.to - ramp.from) * progress, on: target)
        guard progress >= 1 else { return }
        self.ramp = nil
        ticker.stop()
        if ramp.releases {
            record = nil
            store.record = nil
            requested = nil
        }
    }

    private func write(_ level: Double, on target: BrightnessScreen) {
        target.level = level
        lastWrite = now()
        guard var record else { return }
        record.lastWritten = level
        self.record = record
        store.record = record
    }

    private func cancelRamp() {
        ramp = nil
        ticker.stop()
    }
}
