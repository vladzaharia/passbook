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
    /// Where a running ramp is heading; nil whenever the screen reads `lastWritten`.
    var target: Double?

    init(original: Double, lastWritten: Double, target: Double? = nil) {
        self.original = original
        self.lastWritten = lastWritten
        self.target = target
    }
}

extension BrightnessRecord {
    /// The screen still shows what this shell wrote: `lastWritten`, or anywhere on the way to `target` of a ramp
    /// the process died in, within 0.01.
    func screenStillReadsOurs(_ level: Double) -> Bool {
        let low = min(lastWritten, target ?? lastWritten) - 0.01, high = max(lastWritten, target ?? lastWritten) + 0.01
        return level >= low && level <= high
    }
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

/// A one-shot timer the controller can cancel (300 ms in the app, by hand in tests).
@MainActor
protocol BrightnessDelaying: AnyObject {
    func after(_ seconds: TimeInterval, _ work: @escaping @MainActor () -> Void)
    func cancel()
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
    /// A resign shorter than this (Control Center, a Guided Access prompt) does not move the screen.
    nonisolated static let resignDebounce: TimeInterval = 0.3
    /// The record is saved at most this often while a ramp runs, and once more when it ends.
    nonisolated static let persistInterval: TimeInterval = 1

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
    private let delayer: BrightnessDelaying
    private let now: () -> TimeInterval
    private let reduceMotion: () -> Bool
    private let allowed: () -> Bool

    private(set) var record: BrightnessRecord?
    /// What the page last asked for. Kept across a resign and a screen move so the return applies it.
    private(set) var requested: BrightnessRequest?
    private var ramp: Ramp?
    private var tracked: BrightnessScreen?
    private var lastWrite = -TimeInterval.infinity
    private var lastPersist = -TimeInterval.infinity
    private var restorePending = false
    private(set) var active: Bool

    init(screen: @escaping () -> BrightnessScreen?, store: BrightnessRecordStoring, ticker: BrightnessTicking,
         delayer: BrightnessDelaying, now: @escaping () -> TimeInterval, reduceMotion: @escaping () -> Bool,
         allowed: @escaping () -> Bool, active: Bool = true) {
        self.screen = screen
        self.store = store
        self.ticker = ticker
        self.delayer = delayer
        self.now = now
        self.reduceMotion = reduceMotion
        self.allowed = allowed
        self.active = active
        record = store.record
    }

    /// An op. The latest wins: a running ramp stops and the new one starts from the level on the screen now.
    /// The router answers `NOT_PERMITTED` before this point, so a refusing profile here is a race, not a normal path.
    func apply(_ request: BrightnessRequest, foreground: Bool = true) -> Outcome {
        cancelRamp()
        guard allowed() else { restore(forget: true); return .unsupported }
        guard let current = screen() else { requested = request; return .ok }  // no window yet: not a refusal
        // An external screen is not transient: the page is told, and keeps being told, until it is back on the built-in one.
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
        if let screen, stored.screenStillReadsOurs(screen.level) { screen.level = stored.original }
        record = nil
        store.record = nil
    }

    /// Cancel the ramp and put the original back. `forget` also drops what the page asked for.
    func restore(forget: Bool) {
        cancelRamp()
        delayer.cancel()
        restorePending = false
        if let record, let target = tracked ?? screen() { target.level = record.original }
        record = nil
        store.record = nil
        if forget { requested = nil; tracked = nil }
    }

    /// The ramp stops now; the original goes back only if the app stays away for the debounce.
    func willResignActive() {
        active = false
        cancelRamp()
        guard record != nil else { return }
        restorePending = true
        delayer.after(Self.resignDebounce) { [weak self] in self?.restore(forget: false) }
    }

    /// Suspension is next and runs no timers: a restore still waiting for its debounce happens now.
    func didEnterBackground() {
        guard restorePending else { return }
        restore(forget: false)
    }

    func didBecomeActive() {
        let resumed = !active
        active = true
        if restorePending {
            // Back before the debounce ran: the screen still holds our level and the record is good.
            delayer.cancel()
            restorePending = false
        } else if resumed {
            // The resign put the original back; capture again rather than trust what is on the screen.
            record = nil
            store.record = nil
        }
        // No resign before this activation (the launch one): the record, if any, is the user's original; keep it.
        reapply()
    }

    /// The scene moved to another screen, or got its first one: put the original back on the one we wrote and
    /// apply the request on the new one when it is the built-in screen.
    func screenMayHaveChanged() {
        if let old = tracked {
            if let now = screen(), now.identity === old.identity { return }
            cancelRamp()
            if let record { old.level = record.original }
            record = nil
            store.record = nil
            tracked = nil
        }
        reapply()
    }

    private func reapply() {
        guard allowed(), active, !restorePending, let request = requested,
              let current = screen(), current.isBuiltIn else { return }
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
                persist()
            }
            target = level
            releases = false
        } else {
            guard let record else { requested = nil; return }  // nothing captured: nothing to hand back
            target = record.original
            releases = true
        }
        let instant = request.rampMs == 0 || reduceMotion()
        if !instant, var record {
            // A kill mid-ramp must still find the screen between lastWritten and target.
            record.target = target
            self.record = record
            persist()
        }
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
        let done = progress >= 1
        write(done ? ramp.to : ramp.from + (ramp.to - ramp.from) * progress, on: target, final: done)
        guard done else { return }
        self.ramp = nil
        ticker.stop()
        if ramp.releases {
            record = nil
            store.record = nil
            requested = nil
        }
    }

    private func write(_ level: Double, on target: BrightnessScreen, final: Bool) {
        if target.level != level { target.level = level }  // same level: nothing to tell the display
        lastWrite = now()
        guard var record else { return }
        record.lastWritten = level
        if final { record.target = nil }
        self.record = record
        if final || now() - lastPersist >= Self.persistInterval { persist() }
    }

    private func persist() {
        store.record = record
        lastPersist = now()
    }

    /// A ramp stopped early: the stored `lastWritten` must be what the screen reads, since a kill can follow at once.
    private func cancelRamp() {
        let interrupted = ramp != nil
        ramp = nil
        ticker.stop()
        if interrupted, var record {
            record.target = nil
            self.record = record
            persist()
        }
    }
}
