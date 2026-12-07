import UIKit

/// The built-in screen's backlight through UIKit. Identity is the `UIScreen` object.
@MainActor
final class UIKitBrightnessScreen: BrightnessScreen {
    let screen: UIScreen
    init(_ screen: UIScreen) { self.screen = screen }
    var identity: AnyObject { screen }
    var level: Double {
        get { Double(screen.brightness) }
        set { screen.brightness = CGFloat(newValue) }
    }
    /// The device's own screen backs the app's window scene; an external display backs an external-display scene.
    var isBuiltIn: Bool { Self.builtIn() === screen }

    /// The screen of the connected `.windowApplication` scene, never an AirPlay, wired or Stage Manager display.
    static func builtIn() -> UIScreen? {
        UIApplication.shared.connectedScenes.lazy
            .compactMap { $0 as? UIWindowScene }
            .first { $0.session.role == .windowApplication }?.screen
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
    func after(_ seconds: TimeInterval, _ work: @escaping @MainActor () -> Void) {
        cancel()
        let timer = Timer(timeInterval: seconds, repeats: false) { _ in MainActor.assumeIsolated { work() } }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }
    func cancel() { timer?.invalidate(); timer = nil }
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
    func didBecomeActive() { controller.didBecomeActive() }
    func sceneDisconnected(_ scene: UIScene) { controller.restore(forget: true) }
    func teardown() {
        controller.restore(forget: true)
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
    }
}
