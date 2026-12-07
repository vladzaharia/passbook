import UIKit

/// The built-in screen's backlight through UIKit. Identity is the `UIScreen` object.
@MainActor
final class UIKitBrightnessScreen: BrightnessScreen {
    let screen: UIScreen
    private let builtInScreen: () -> AnyObject?
    init(_ screen: UIScreen, builtIn: @escaping () -> AnyObject? = { UIKitBrightnessScreen.builtIn() }) {
        self.screen = screen
        builtInScreen = builtIn
    }
    var identity: AnyObject { screen }
    var level: Double {
        get { Double(screen.brightness) }
        set { screen.brightness = CGFloat(newValue) }
    }
    var isBuiltIn: Bool { builtInScreen() === screen }

    /// The device's own panel. Under Stage Manager a window on an external display keeps the `.windowApplication`
    /// scene role, so the role cannot tell. `UIScreen.main` is deprecated (iOS 16) but still names the built-in panel
    /// on every supported iOS, and there is no scene-based API for it.
    static func builtIn() -> UIScreen? {
        UIScreen.main
    }
}

/// The persisted `{original, lastWritten}` pair.
final class DefaultsBrightnessStore: BrightnessRecordStoring {
    private let defaults: UserDefaults
    private let key = "brightness.record"
    init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    var record: BrightnessRecord? {
        get { defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(BrightnessRecord.self, from: $0) } }
        set {
            if let newValue, let data = try? JSONEncoder().encode(newValue) { defaults.set(data, forKey: key) } else { defaults.removeObject(forKey: key) }
        }
    }
}

@MainActor
final class TimerBrightnessTicker: BrightnessTicking {
    private var timer: Timer?
    func start(_ tick: @escaping @MainActor () -> Void) {
        timer?.invalidate()
        let timer = Timer(timeInterval: BrightnessController.step, repeats: true) { _ in
            MainActor.assumeIsolated { tick() }
        }
        RunLoop.main.add(timer, forMode: .common)  // keeps firing while a scroll or Control Center tracks touches
        self.timer = timer
    }
    func stop() { timer?.invalidate(); timer = nil }
}

@MainActor
final class TimerBrightnessDelayer: BrightnessDelaying {
    private var timer: Timer?
    private var work: (@MainActor () -> Void)?
    private var task = UIBackgroundTaskIdentifier.invalid

    /// The debounce holds a background task, so a resign that goes straight to the background still gets to run it.
    func after(_ seconds: TimeInterval, _ work: @escaping @MainActor () -> Void) {
        cancel()
        self.work = work
        task = UIApplication.shared.beginBackgroundTask(withName: "brightness.restore") { [weak self] in
            MainActor.assumeIsolated { self?.expire() }
        }
        let timer = Timer(timeInterval: seconds, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.expire() }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    /// The timer fired, or the system is about to suspend the task: run the restore first, then give the task back.
    func expire() {
        let pending = work
        cancel()
        pending?()
    }

    func cancel() {
        timer?.invalidate()
        timer = nil
        work = nil
        endTask()
    }

    private func endTask() {
        if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
        task = .invalid
    }

    deinit {
        let leftover = task
        if leftover != .invalid { Task { @MainActor in UIApplication.shared.endBackgroundTask(leftover) } }
    }
}

/// The page's `brightness` op (G15). Advertised and answered only where the profile lets the page own the
/// backlight; the router already answers `NOT_PERMITTED` elsewhere, so this handler never does.
@MainActor
final class BrightnessHandler: BridgeHandler {
    let ops: Set<String> = ["brightness"]
    var features: [String] { allowed() ? ["brightness"] : [] }

    private let controller: BrightnessController
    private let allowed: () -> Bool
    private var observers: [NSObjectProtocol] = []

    init(controller: BrightnessController, allowed: @escaping () -> Bool) {
        self.controller = controller
        self.allowed = allowed
    }

    convenience init(window: @escaping () -> UIWindow?, allowed: @escaping () -> Bool,
                     store: BrightnessRecordStoring = DefaultsBrightnessStore(),
                     active: @escaping () -> Bool = { UIApplication.shared.applicationState == .active }) {
        let controller = BrightnessController(
            screen: { window()?.windowScene.map { UIKitBrightnessScreen($0.screen) } },
            store: store, ticker: TimerBrightnessTicker(), delayer: TimerBrightnessDelayer(), now: { ProcessInfo.processInfo.systemUptime },
            reduceMotion: { UIAccessibility.isReduceMotionEnabled }, allowed: allowed, active: active())
        self.init(controller: controller, allowed: allowed)
    }

    func attach(_ context: BridgeContext) {
        let center = NotificationCenter.default
        observers = [UIScreen.didConnectNotification, UIScreen.didDisconnectNotification].map {
            center.addObserver(forName: $0, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.controller.screenMayHaveChanged() }
            }
        }
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.didEnterBackground() }
        })
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard let id = message.body["id"] as? String, (1...100).contains(id.count) else { return }
        let outcome: BrightnessController.Outcome
        switch BrightnessRequest.parse(message.body) {
        case .unsupported: outcome = .unsupported
        case .request(let request): outcome = controller.apply(request, foreground: message.inForeground)
        }
        var fields: [String: Any] = ["event": "shellResult", "ok": outcome == .ok]
        if outcome == .unsupported { fields["code"] = "UNSUPPORTED" }
        reply.result(id: id, fields: fields)
    }

    /// A profile is being applied (the router still reads the old one). One that does not let the page own the
    /// backlight gives it back, so an op that landed while the lock was ending cannot outlive the type change.
    func profileApplied(_ profile: DeviceModeProfile) {
        if !profile.allows(op: "brightness", body: [:]) { controller.restore(forget: true) }
    }

    func restoreAtLaunch() {
        controller.restoreAtLaunch(on: UIKitBrightnessScreen.builtIn().map { UIKitBrightnessScreen($0) })
    }

    func restore() { controller.restore(forget: true) }
    func screenMayHaveChanged() { controller.screenMayHaveChanged() }

    func pageStarted() { controller.restore(forget: true) }
    func willResignActive() { controller.willResignActive() }
    func didEnterBackground() { controller.didEnterBackground() }
    func didBecomeActive() { controller.didBecomeActive() }
    func sceneDisconnected(_ scene: UIScene) { controller.restore(forget: true) }
    func teardown() {
        controller.restore(forget: true)
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
    }
}
