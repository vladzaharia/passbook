/// The `tagWrite` bridge feature: `tagCommand` (raw Type 2 frames) and `tagWrite` (NDEF on Types 3, 4 and 5) on
/// the tag `TagSessionHandler` holds. Both need a `write` session; the machine bounds its hold window and checks
/// every frame against the `write` allow-list. `tagWriteRecord` says a `B` record is accepted.
@MainActor
final class TagWriteHandler: BridgeHandler {
    static let feature = "tagWrite"
    static let recordFeature = "tagWriteRecord"

    let ops: Set<String> = ["tagCommand", "tagWrite"]
    var features: [String] { isAvailable() ? [Self.feature, Self.recordFeature] : [] }

    private let machine: TagSessionMachine
    private let isAvailable: () -> Bool
    private var enabled = false

    init(machine: TagSessionMachine, isAvailable: @escaping () -> Bool) {
        self.machine = machine
        self.isAvailable = isAvailable
    }

    func helloReceived(_ message: BridgeMessage) {
        enabled = message.wireVersion == 2 && (message.body["features"] as? [String])?.contains(Self.feature) == true
    }

    func pageStarted() { enabled = false }
    func teardown() { enabled = false }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard enabled, message.ready, message.wireVersion == 2 else { return }
        let body = message.body
        guard let id = TagSessionHandler.id(body["id"]) else { return }
        let session = TagSessionHandler.id(body["session"])
        switch message.op {
        case "tagCommand":
            guard let session, let frames = TagSessionHandler.hexList(body["frames"]) else {
                reply.emit(["event": "tagCommand", "id": id, "session": session ?? id, "responses": [String](), "refused": "APDU_REFUSED"])
                return
            }
            machine.command(id: id, session: session, frames: frames)
        case "tagWrite":
            guard let session else { return }
            let lock = body["lock"] as? String
            guard let items = body["ndef"] as? [[String: Any]], lock == "none" || lock == "permanent" else {
                reply.emit(["event": "tagWriteFailed", "id": id, "session": session, "code": "UNSUPPORTED"])
                return
            }
            machine.write(id: id, session: session, records: NdefWrite.records(items), lock: lock == "permanent")
        default: break
        }
    }
}
