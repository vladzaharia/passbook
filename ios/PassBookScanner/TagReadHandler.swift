import Foundation

/// The v2 desk tag read: `tagRead` and `tagCancel`. The result goes out as an `nfc-tag` scan through the scan gate.
@MainActor
final class TagReadHandler: BridgeHandler {
    let ops: Set<String> = ["tagRead", "tagCancel"]
    var features: [String] { hardware.tagReadUsable ? ["tagReadRecord"] : [] }

    private let hardware: ScannerHardware
    private let scan: ScanHandler

    init(hardware: ScannerHardware, scan: ScanHandler) {
        self.hardware = hardware
        self.scan = scan
        hardware.onTag = { [weak scan] id, result in scan?.sendTagScan(id: id, result: result) }
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        let request = message.body
        switch message.op {
        case "tagRead":
            guard message.ready, message.wireVersion == 2, message.inForeground,
                  let id = request["id"] as? String, (1...100).contains(id.count),
                  let prompt = request["prompt"] as? String, prompt.count <= 200,
                  let timeoutMs = request["timeoutMs"] as? Int, (1...60000).contains(timeoutMs) else {
                if message.ready, message.wireVersion == 2 {
                    Log.bridge.error("tagRead.invalid")
                    reply.emit(["event": "cancelled"])
                }
                return
            }
            // A read in flight keeps its own verdict: say busy, never cancelled.
            guard !scan.isBusy, !hardware.tagReading else { reply.emit(["event": "busy", "id": id]); return }
            hardware.readTag(id: id, prompt: prompt, timeoutMs: timeoutMs)
        default:
            guard message.wireVersion == 2, let id = request["id"] as? String else { return }
            hardware.cancelTag(id: id)
        }
    }

    func helloReceived(_ message: BridgeMessage) {
        hardware.tagsEnabled = message.wireVersion == 2
    }

    func pageStarted() {
        hardware.tagsEnabled = false
    }
}
