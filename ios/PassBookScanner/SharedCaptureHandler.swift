import Foundation
import UIKit

/// These native ports cannot be configured by the page. A production trust provider must use a pinned
/// issuer, native managed opt-in, a private signing key, and a current authenticated actor/session binding.
@MainActor
protocol SharedCaptureTrust: AnyObject {
    var qualified: Bool { get }
    /// Native provisioning calls this whenever the managed binding becomes qualified or stale.
    var onQualificationChange: (() -> Void)? { get set }
    func authorize(_ intent: SharedCaptureIntent, surface: SharedCaptureSurface) async -> SharedReaderLease?
    func remainsCurrent(_ lease: SharedReaderLease, surface: SharedCaptureSurface) async -> Bool
    /// Seal and sign the server's shared-reader context using only native managed keys. Never return the observation.
    func seal(_ observation: TagReadResult, intent: SharedCaptureIntent, lease: SharedReaderLease) async -> SharedReaderEnvelope?
}

/// The reader must report confirmed removal; ending or invalidating a sheet alone is not removal.
@MainActor
protocol SharedCaptureReader: AnyObject {
    var confirmsRemoval: Bool { get }
    var available: Bool { get }
    /// Native ownership spans every window and any external reader, never a JS-selected handle.
    /// It must survive a restart with an unconfirmed card, refusing a new read until verified absence.
    func acquire(owner: UUID) -> Bool
    /// Called before a session begins, or only after confirmed removal/absence once it has begun.
    func release(owner: UUID)
    func begin(owner: UUID, events: SharedCaptureEvents)
    func stop(owner: UUID)
}

@MainActor
protocol SharedCaptureEvents: AnyObject {
    func sharedDetected(owner: UUID, observation: TagReadResult)
    func sharedRemoved(owner: UUID)
    /// A closed session without confirmed absence keeps the antenna locked.
    func sharedClosed(owner: UUID, noCard: Bool)
}

/// The default factory supplies neither port, so the feature cannot be advertised or armed.
@MainActor
final class SharedCaptureHandler: BridgeHandler, SharedCaptureEvents {
    let ops: Set<String> = ["sharedSunCapture", "sharedSunCancel"]
    private let emitter: BridgeEmitter
    private let clock: TagSessionClock
    private let trust: SharedCaptureTrust?
    private let reader: SharedCaptureReader?
    private let surface: () -> SharedCaptureSurface?
    private let busy: () -> Bool
    private let onActive: (Bool) -> Void
    private let onFeaturesChanged: () -> Void
    private var enabled = false
    private var negotiatedVersion = 1
    private var usedIds = Set<String>()
    private var active: Active?
    nonisolated(unsafe) private var background: NSObjectProtocol?

    private final class Active {
        let id: String
        let owner = UUID()
        let intent: SharedCaptureIntent
        let surface: SharedCaptureSurface
        var deadline: Int
        var timer: TagSessionTimer?
        var task: Task<Void, Never>?
        var readerStarted = false
        var seen = false
        var replied = false
        var stopped = false
        var notify = true
        init(id: String, intent: SharedCaptureIntent, surface: SharedCaptureSurface, deadline: Int) {
            self.id = id; self.intent = intent; self.surface = surface; self.deadline = deadline
        }
    }

    init(emitter: BridgeEmitter, clock: TagSessionClock, trust: SharedCaptureTrust?, reader: SharedCaptureReader?,
         surface: @escaping () -> SharedCaptureSurface?, busy: @escaping () -> Bool,
         onActive: @escaping (Bool) -> Void, onFeaturesChanged: @escaping () -> Void = {}) {
        self.emitter = emitter; self.clock = clock; self.trust = trust; self.reader = reader
        self.surface = surface; self.busy = busy; self.onActive = onActive; self.onFeaturesChanged = onFeaturesChanged
        trust?.onQualificationChange = { [weak self] in self?.qualificationChanged() }
        background = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.stop(notify: true) }
        }
    }

    deinit { if let background { NotificationCenter.default.removeObserver(background) } }

    var features: [String] {
        negotiatedVersion == 2 && trust?.qualified == true && reader?.available == true
            && reader?.confirmsRemoval == true && surface() != nil ? ["sharedSunCapture"] : []
    }

    func helloReceived(_ message: BridgeMessage) {
        if active != nil { stop(notify: false) }
        negotiatedVersion = message.wireVersion
        enabled = message.wireVersion == 2 && (message.body["features"] as? [String])?.contains("sharedSunCapture") == true
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard enabled, message.ready, message.version == 2, message.wireVersion == 2 else { return }
        guard let command = SharedCaptureCommand.parse(message.body, now: clock.nowMs) else {
            if message.op == "sharedSunCapture", let id = SharedCaptureCommand.validId(message.body["id"]),
               !usedIds.contains(id.lowercased()), active?.id != id, usedIds.count < 2048 {
                usedIds.insert(id.lowercased())
                cancelled(id)
            }
            return
        }
        switch command {
        case .cancel(let id):
            guard let active, active.id == id, surface() == active.surface else { return }
            stop(notify: true)
        case .capture(let id, let intent):
            // Never answer a duplicate id: it could close the page's live operation.
            guard !usedIds.contains(id.lowercased()), usedIds.count < 2048 else { return }
            usedIds.insert(id.lowercased())
            guard message.inForeground, let surface = surface(),
                  trust?.qualified == true, reader?.available == true, reader?.confirmsRemoval == true, active == nil, !busy() else {
                cancelled(id); return
            }
            let window = min(SharedCaptureCommand.maxCaptureMs, intent.expiresAt - clock.nowMs)
            let current = Active(id: id, intent: intent, surface: surface,
                                 deadline: clock.monotonicMs + window)
            guard SharedCaptureExclusive.acquire(current.owner) else { cancelled(id); return }
            guard reader?.acquire(owner: current.owner) == true else {
                SharedCaptureExclusive.release(current.owner)
                cancelled(id)
                return
            }
            active = current
            onActive(true)
            current.timer = clock.after(ms: window) { [weak self, weak current] in
                guard let self, let current, self.active === current else { return }
                self.stop(notify: true)
            }
            current.task = Task { @MainActor [weak self, weak current] in
                guard let self, let current, let trust = self.trust,
                      let lease = await trust.authorize(intent, surface: surface), self.active === current,
                      !current.stopped, self.withinWindow(current), trust.qualified,
                      lease.valid(for: intent, surface: surface, now: self.clock.nowMs),
                      await trust.remainsCurrent(lease, surface: surface), self.active === current,
                      !current.stopped, self.withinWindow(current), self.surface() == surface,
                      self.reader?.available == true, self.reader?.confirmsRemoval == true else {
                    if let self, let current, self.active === current { self.stop(notify: true) }
                    return
                }
                current.deadline = min(current.deadline, self.clock.monotonicMs + lease.expiresAt - self.clock.nowMs)
                current.timer?.cancel()
                current.timer = self.clock.after(ms: max(0, current.deadline - self.clock.monotonicMs)) { [weak self, weak current] in
                    guard let self, let current, self.active === current else { return }
                    self.stop(notify: true)
                }
                current.readerStarted = true
                self.lease = lease
                self.reader?.begin(owner: current.owner, events: self)
            }
        }
    }

    private func qualificationChanged() {
        if trust?.qualified != true { stop(notify: true) }
        onFeaturesChanged()
    }

    private var lease: SharedReaderLease?
    private func withinWindow(_ current: Active) -> Bool {
        clock.monotonicMs < current.deadline && clock.nowMs < current.intent.expiresAt
    }

    func sharedDetected(owner: UUID, observation: TagReadResult) {
        guard let current = active, current.owner == owner, !current.seen, !current.stopped, let lease, let trust else { return }
        current.seen = true
        guard withinWindow(current), let uid = observation.uid,
              [8, 14, 16, 20].contains(uid.utf8.count), uid.utf8.allSatisfy({ ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 70) || ($0 >= 97 && $0 <= 102) }),
              !observation.uidRandom, !observation.incomplete, let record = observation.ndef,
              record.type == "U", (1...1024).contains(record.value.utf8.count) else { stop(notify: true); return }
        current.task = Task { @MainActor [weak self, weak current] in
            guard let self, let current,
                  let sealed = await trust.seal(observation, intent: current.intent, lease: lease),
                  self.active === current, !current.stopped, self.withinWindow(current),
                  trust.qualified, lease.valid(for: current.intent, surface: current.surface, now: self.clock.nowMs),
                  await trust.remainsCurrent(lease, surface: current.surface), self.active === current,
                  !current.stopped, self.withinWindow(current), self.surface() == current.surface,
                  let wire = sealed.wire(for: lease) else {
                if let self, let current, self.active === current { self.stop(notify: true) }
                return
            }
            current.replied = true
            if self.mayNotify(current) { self.emitter.emit(["event": "sharedSunCapture", "id": current.id, "sealed": wire]) }
            // The reader remains exclusive until it positively reports removal.
        }
    }

    func sharedRemoved(owner: UUID) {
        guard let current = active, current.owner == owner else { return }
        if !current.replied && mayNotify(current) { cancelled(current.id); current.replied = true }
        current.stopped = true
        current.task?.cancel()
        if current.readerStarted { reader?.stop(owner: current.owner) }
        release(current)
    }

    func sharedClosed(owner: UUID, noCard: Bool) {
        guard let current = active, current.owner == owner else { return }
        if !current.replied && mayNotify(current) { cancelled(current.id); current.replied = true }
        current.stopped = true
        current.task?.cancel()
        if noCard { release(current) }
    }

    func pageStarted() { enabled = false; negotiatedVersion = 1; stop(notify: false) }
    func teardown() { enabled = false; negotiatedVersion = 1; stop(notify: false) }

    private func cancelled(_ id: String) { emitter.emit(["event": "sharedSunCancelled", "id": id]) }
    private func mayNotify(_ current: Active) -> Bool { current.notify && surface() == current.surface }
    private func stop(notify: Bool) {
        guard let current = active else { return }
        current.notify = current.notify && notify
        current.stopped = true
        current.task?.cancel()
        if !current.replied && mayNotify(current) { cancelled(current.id); current.replied = true }
        if current.readerStarted { reader?.stop(owner: current.owner) } else { release(current) }
    }
    private func release(_ current: Active) {
        guard active === current else { return }
        current.timer?.cancel(); current.task?.cancel()
        active = nil; lease = nil
        reader?.release(owner: current.owner)
        SharedCaptureExclusive.release(current.owner)
        onActive(false)
    }
}
