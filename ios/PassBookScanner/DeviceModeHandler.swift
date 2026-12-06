import UIKit

/// What a profile touches in the app. The view controller fills these in; tests record them.
struct DeviceModeEffects {
    var apply: (DeviceModeProfile) -> Void = { _ in }
    var teardown: (DeviceModeTeardownStep) -> Void = { _ in }
    var wipe: (DeviceModeWipeStep) async -> Void = { _ in }
    var returnToScan: () -> Void = {}
    var unloadPage: () async -> Void = {}
}

/// At most one `power` event a minute, whatever the battery does.
struct PowerThrottle {
    let interval: TimeInterval
    private var last: Date?

    init(interval: TimeInterval = 60) { self.interval = interval }

    mutating func allow(at now: Date) -> Bool {
        if let last, now.timeIntervalSince(last) < interval { return false }
        last = now
        return true
    }
}

/// The page's three heat states: nominal and fair are nominal, serious slows the camera, critical stops it.
func thermalStateName(_ state: ProcessInfo.ThermalState) -> String {
    switch state {
    case .nominal, .fair: return "nominal"
    case .serious: return "slow"
    case .critical: return "off"
    @unknown default: return "nominal"
    }
}

/// Device modes (kiosk, Customer screen, Monitor). The shell reads the stored type itself and applies the
/// profile; the page's one message, the `deviceMode` hint, only asks for another read.
@MainActor
final class DeviceModeHandler: BridgeHandler, DeviceModePlatform {
    let ops: Set<String> = ["deviceMode"]
    let features = ["deviceMode", "power"]

    private let emitter: BridgeEmitter
    /// Set by the view controller once it exists; the controller reads none of it before then.
    var effects: DeviceModeEffects
    private let clock: () -> Date
    private var throttle = PowerThrottle()
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []
    private(set) var controller: DeviceModeController!

    init(store: DeviceModeStoring, reader: ModeReading, lock: DeviceLocking, effects: DeviceModeEffects,
         emitter: BridgeEmitter, clock: @escaping () -> Date = Date.init,
         dedicated: @escaping () -> Bool = { ManagedConfig.current().dedicated }) {
        self.emitter = emitter
        self.effects = effects
        self.clock = clock
        controller = DeviceModeController(store: store, reader: reader, lock: lock, platform: self, dedicated: dedicated)
    }

    var profile: DeviceModeProfile { controller.profile }

    // MARK: BridgeHandler

    /// The hint. Only `version`, `op` and a 1 to 100 character `id` are accepted; nothing in it names a type.
    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard Set(message.body.keys).isSubset(of: ["version", "op", "id"]),
              let id = message.body["id"] as? String, (1...100).contains(id.count) else { return }
        Task { await controller.refresh(id: id) }
    }

    func postHello(_ message: BridgeMessage) {
        if let last = controller.lastEvent { send(last) }
        sendPower(thermalChanged: true)
    }

    func pageStarted() { controller.pageStarted() }
    func pageLoaded() { Task { await controller.refresh() } }
    func didBecomeActive() { Task { await controller.foreground() } }

    /// Cold start, after the persisted profile is applied and the page is loading.
    func start() {
        Task { await controller.start() }
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.controller.refresh() }
        }
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIAccessibility.guidedAccessStatusDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.controller.lockChanged() }
        })
        observers.append(center.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.sendPower(thermalChanged: true) }
        })
        UIDevice.current.isBatteryMonitoringEnabled = true
        for name in [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.sendPower() }
            })
        }
    }

    func teardown() {
        timer?.invalidate()
        timer = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
    }

    // MARK: DeviceModePlatform

    func apply(_ profile: DeviceModeProfile) { effects.apply(profile) }

    func teardownSteps() { DeviceModeTeardownStep.allCases.forEach(effects.teardown) }

    func unloadPage() async { await effects.unloadPage() }

    func wipe() async {
        for step in DeviceModeWipeStep.allCases { await effects.wipe(step) }
    }

    func returnToScan() { effects.returnToScan() }

    func send(_ event: DeviceModeEvent) { emitter.emit(event.fields) }

    func sendLockChanged(lock: DeviceModeLock, support: DeviceModeLockSupport) {
        emitter.emit(["event": "lockChanged", "lock": lock.rawValue, "lockSupport": support.rawValue])
    }

    /// A heat change goes out at once, outside the once-a-minute battery throttle.
    private func sendPower(thermalChanged: Bool = false) {
        let device = UIDevice.current
        guard thermalChanged || throttle.allow(at: clock()) else { return }
        emitter.emit(DeviceModeHandler.powerFields(level: device.batteryLevel, state: device.batteryState,
                                                   thermal: ProcessInfo.processInfo.thermalState))
    }

    /// No battery level (-1) leaves `pct` and `charging` out; the heat still goes.
    static func powerFields(level: Float, state: UIDevice.BatteryState, thermal: ProcessInfo.ThermalState) -> [String: Any] {
        var fields: [String: Any] = ["event": "power", "thermalState": thermalStateName(thermal)]
        if level >= 0 {
            fields["pct"] = min(100, max(0, Int((level * 100).rounded())))
            fields["charging"] = state == .charging || state == .full
        }
        return fields
    }
}
