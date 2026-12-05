import Foundation
import UIKit

/// The `tagProgram` bridge feature: `tagSession`, `apdu` and `tagSessionEnd`. The app holds one tag open and
/// relays APDUs from the page through the allow-list for the session's intent. `tagCommand` and `tagWrite`
/// belong to `TagWriteHandler`.
@MainActor
final class TagSessionHandler: BridgeHandler {
    static let feature = "tagProgram"

    static let holdFeature = "tagHold"
    /// The shell may lift the zero-key refusal for one server-named frame under a natively verified `blank` hold (I9b).
    static let blankLiftFeature = "tagBlankLift"

    let ops: Set<String> = ["tagSession", "apdu", "tagSessionEnd", "tagSessionHold"]
    /// `tagHold` and `tagBlankLift` are listed only when the shell can fetch a hold itself; the lift never rides Bluetooth.
    var features: [String] {
        guard isAvailable() else { return [] }
        guard machine.holds != nil else { return [Self.feature] }
        return [Self.feature, Self.holdFeature] + (machine.transport.mayLift ? [Self.blankLiftFeature] : [])
    }

    private let machine: TagSessionMachine
    private let clock: TagSessionClock
    private let isAvailable: () -> Bool
    private let isBusy: () -> Bool
    private var enabled = false
    nonisolated(unsafe) private var background: NSObjectProtocol?

    init(machine: TagSessionMachine, clock: TagSessionClock, isAvailable: @escaping () -> Bool, isBusy: @escaping () -> Bool) {
        self.machine = machine
        self.clock = clock
        self.isAvailable = isAvailable
        self.isBusy = isBusy
        // Not `willResignActive`: the NFC sheet itself resigns the app, which would end every session.
        background = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.machine.reset(notify: true) }
        }
    }

    deinit { if let background { NotificationCenter.default.removeObserver(background) } }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard enabled, message.ready, message.wireVersion == 2 else { return }
        let body = message.body
        switch message.op {
        case "tagSession":
            // Every refused start answers `tagLost{session: <op id>}`. A bare `cancelled` or `busy` would
            // cancel the page's unrelated work.
            guard let id = Self.id(body["id"]) else { return }
            guard message.inForeground, isAvailable() else { lost(id, reply); return }
            switch TagSessionRequest.parse(body, nowMs: clock.nowMs) {
            case .failure(let refusal):
                Log.bridge.error("tagSession.refused \(refusal == .window ? "window" : "invalid", privacy: .public)")
                lost(id, reply)
            case .success(let request):
                // A reused live id must not end the page's view of its own session.
                if machine.isLive(id) { return }
                if isBusy() { lost(id, reply); return }
                switch machine.start(request) {
                case .started: break
                case .busy, .unavailable: lost(id, reply)
                }
            }
        case "apdu":
            // Exactly one `apdu` answer per op.
            guard let id = Self.id(body["id"]) else { return }
            guard let session = Self.id(body["session"]), let apdus = Self.hexList(body["apdus"]) else {
                reply.emit(["event": "apdu", "id": id, "session": Self.id(body["session"]) ?? id, "responses": [String](), "refused": "APDU_REFUSED"])
                return
            }
            machine.relay(id: id, session: session, apdus: apdus)
        case "tagSessionHold":
            guard let id = Self.id(body["id"]) else { return }
            guard let session = Self.id(body["session"]), let hold = body["hold"] as? String, (1...100).contains(hold.count),
                  let name = body["intent"] as? String, name == "write" || name == "program",
                  let intent = ReaderIntent(rawValue: name) else {
                reply.emit(["event": "tagHoldFailed", "id": id, "session": Self.id(body["session"]) ?? id, "code": HoldRefusal.unverified.rawValue])
                return
            }
            machine.upgrade(id: id, session: session, hold: hold, intent: intent)
        default:
            guard let session = Self.id(body["session"]) else { return }
            let message = body["message"] as? String
            machine.end(session: session, message: message.flatMap { $0.count <= 200 ? $0 : nil })
        }
    }

    func helloReceived(_ message: BridgeMessage) {
        enabled = message.wireVersion == 2 && (message.body["features"] as? [String])?.contains(Self.feature) == true
    }

    func pageStarted() { end() }

    private func lost(_ id: String, _ reply: BridgeEmitter) {
        reply.emit(["event": "tagLost", "session": id])
    }
    func teardown() { end() }

    private func end() {
        enabled = false
        machine.reset()
    }

    static func id(_ value: Any?) -> String? {
        guard let id = value as? String, (1...100).contains(id.count) else { return nil }
        return id
    }

    /// 1 to 32 hex strings, each even in length and at most 520 characters.
    static func hexList(_ value: Any?) -> [String]? {
        guard let list = value as? [String], (1...32).contains(list.count),
              list.allSatisfy({ ApduAllowList.bytes($0) != nil }) else { return nil }
        return list
    }
}
