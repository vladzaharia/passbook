import Foundation

/// The `tagProgram` bridge feature: `tagSession`, `apdu` and `tagSessionEnd`. The app holds one tag open and
/// relays APDUs from the page through the allow-list for the session's intent. `tagCommand` and `tagWrite`
/// belong to `TagWriteHandler`.
@MainActor
final class TagSessionHandler: BridgeHandler {
    static let feature = "tagProgram"

    let ops: Set<String> = ["tagSession", "apdu", "tagSessionEnd"]
    var features: [String] { isAvailable() ? [Self.feature] : [] }

    private let machine: TagSessionMachine
    private let clock: TagSessionClock
    private let isAvailable: () -> Bool
    private let isBusy: () -> Bool
    private var enabled = false

    init(machine: TagSessionMachine, clock: TagSessionClock, isAvailable: @escaping () -> Bool, isBusy: @escaping () -> Bool) {
        self.machine = machine
        self.clock = clock
        self.isAvailable = isAvailable
        self.isBusy = isBusy
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard enabled, message.ready, message.wireVersion == 2 else { return }
        let body = message.body
        switch message.op {
        case "tagSession":
            guard message.inForeground, isAvailable() else { reply.emit(["event": "cancelled"]); return }
            switch TagSessionRequest.parse(body, nowMs: clock.nowMs) {
            case .failure(let refusal):
                Log.bridge.error("tagSession.refused \(refusal == .window ? "window" : "invalid", privacy: .public)")
                reply.emit(["event": "cancelled"])
            case .success(let request):
                // A read or another session in flight keeps its own verdict: say busy, never cancelled.
                if isBusy() { reply.emit(["event": "busy", "id": request.id]); return }
                switch machine.start(request) {
                case .started: break
                case .busy: reply.emit(["event": "busy", "id": request.id])
                case .unavailable: reply.emit(["event": "cancelled"])
                }
            }
        case "apdu":
            guard let id = Self.id(body["id"]), let session = Self.id(body["session"]),
                  let apdus = Self.hexList(body["apdus"]) else { return }
            machine.relay(id: id, session: session, apdus: apdus)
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
    func teardown() { end() }

    private func end() {
        enabled = false
        machine.reset()
    }

    private static func id(_ value: Any?) -> String? {
        guard let id = value as? String, (1...100).contains(id.count) else { return nil }
        return id
    }

    /// 1 to 32 hex strings, each even in length and at most 520 characters.
    private static func hexList(_ value: Any?) -> [String]? {
        guard let list = value as? [String], (1...32).contains(list.count),
              list.allSatisfy({ ApduAllowList.bytes($0) != nil }) else { return nil }
        return list
    }
}
