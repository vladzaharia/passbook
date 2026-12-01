import Foundation

// The tag session state machine. It knows nothing of Core NFC: the system sheet is a `TagSessionPort`, the
// held tag a `HeldTag`, time a `TagSessionClock`, so the unit tests drive it with fakes.
// `frames`, `apdus` and `responses` are never logged here or anywhere in the shell: they can carry a tag
// password. Only codes are logged.

@MainActor
protocol TagSessionTimer {
    func cancel()
}

@MainActor
protocol TagSessionClock {
    var nowMs: Int { get }
    func after(ms: Int, _ action: @escaping @MainActor () -> Void) -> TagSessionTimer
}

/// The system NFC sheet.
@MainActor
protocol TagSessionPort: AnyObject {
    func begin()
    func restartPolling()
    func invalidate(message: String?)
}

/// One connected tag. `transceive` is one ISO 7816 exchange; the answer carries its status word.
@MainActor
protocol HeldTag: AnyObject {
    var read: TagReadResult { get }
    func transceive(_ apdu: [UInt8]) async throws -> [UInt8]
}

/// What the port reports back.
@MainActor
protocol TagSessionEvents: AnyObject {
    /// Exactly one tag was found and connected.
    func portDetected(_ tag: HeldTag)
    /// The sheet is gone: cancelled, timed out, system-ended or the tag was refused.
    func portEnded()
}

/// A `tagSession` request, checked.
struct TagSessionRequest: Equatable {
    enum Refusal: Error { case invalid, window }

    static let maxAheadMs = 5 * 60_000

    let id: String
    let prompt: String
    let timeoutMs: Int
    let intent: ReaderIntent
    let hold: String?
    let expiresAt: Int?

    /// `write` and `program` need a hold and an expiry that is not past and no more than five minutes ahead
    /// (`programArmWindowOk`); `read` ignores both.
    static func parse(_ body: [String: Any], nowMs: Int) -> Result<TagSessionRequest, Refusal> {
        guard let id = body["id"] as? String, (1...100).contains(id.count),
              let prompt = body["prompt"] as? String, (1...200).contains(prompt.count),
              let timeoutMs = body["timeoutMs"] as? Int, (1...60_000).contains(timeoutMs) else { return .failure(.invalid) }
        let intent: ReaderIntent
        if let raw = body["intent"] {
            guard let name = raw as? String, let parsed = ReaderIntent(rawValue: name) else { return .failure(.invalid) }
            intent = parsed
        } else {
            intent = .read
        }
        if intent == .read {
            return .success(TagSessionRequest(id: id, prompt: prompt, timeoutMs: timeoutMs, intent: .read, hold: nil, expiresAt: nil))
        }
        guard let hold = body["hold"] as? String, (1...100).contains(hold.count),
              let expiresAt = body["expiresAt"] as? Int else { return .failure(.invalid) }
        guard expiresAt > nowMs, expiresAt - nowMs <= maxAheadMs else { return .failure(.window) }
        return .success(TagSessionRequest(id: id, prompt: prompt, timeoutMs: timeoutMs, intent: intent, hold: hold, expiresAt: expiresAt))
    }
}

@MainActor
final class TagSessionMachine: TagSessionEvents {
    enum Start { case started, busy, unavailable }

    private final class Active {
        let request: TagSessionRequest
        let port: TagSessionPort
        var tag: HeldTag?
        var sessionId = ""
        var gate = Type4Gate()
        var relaying = false
        var timers: [TagSessionTimer] = []

        init(request: TagSessionRequest, port: TagSessionPort) {
            self.request = request
            self.port = port
        }
    }

    private let emitter: BridgeEmitter
    private let clock: TagSessionClock
    private let makePort: (TagSessionRequest, TagSessionEvents) -> TagSessionPort?
    private let newSessionId: () -> String
    private let onActiveChange: (Bool) -> Void
    private var current: Active?

    var isActive: Bool { current != nil }

    init(emitter: BridgeEmitter, clock: TagSessionClock, makePort: @escaping (TagSessionRequest, TagSessionEvents) -> TagSessionPort?,
         newSessionId: @escaping () -> String = { UUID().uuidString }, onActiveChange: @escaping (Bool) -> Void = { _ in }) {
        self.emitter = emitter
        self.clock = clock
        self.makePort = makePort
        self.newSessionId = newSessionId
        self.onActiveChange = onActiveChange
    }

    func start(_ request: TagSessionRequest) -> Start {
        guard !isActive else { return .busy }
        guard let port = makePort(request, self) else { return .unavailable }
        let active = Active(request: request, port: port)
        current = active
        active.timers.append(clock.after(ms: request.timeoutMs) { [weak self, weak active] in
            guard let self, let active else { return }
            self.expire(active)
        })
        if let expiresAt = request.expiresAt {
            // The native layer bounds the window itself, whatever the page or the server says.
            active.timers.append(clock.after(ms: max(expiresAt - clock.nowMs, 0)) { [weak self, weak active] in
                guard let self, let active else { return }
                self.expire(active)
            })
        }
        onActiveChange(true)
        port.begin()
        return .started
    }

    func portDetected(_ tag: HeldTag) {
        guard let active = current, active.tag == nil else { return }
        if let expiresAt = active.request.expiresAt, clock.nowMs >= expiresAt { expire(active); return }
        active.tag = tag
        active.sessionId = newSessionId()
        // A hold bounds a write or program from the first tap; a read keeps its sheet timeout until it ends.
        if active.request.intent != .read, let sheet = active.timers.first { sheet.cancel() }
        emitter.emit(["event": "tagSession", "id": active.request.id, "session": active.sessionId, "tag": tag.read.wire])
    }

    func portEnded() {
        guard let active = current else { return }
        finish(active, closePort: false)
    }

    /// `tagSessionEnd`: the page is done with the held tag.
    func end(session: String, message: String?) {
        guard let active = current, active.tag != nil, active.sessionId == session else { return }
        close(active, message: message)
        clear(active)
    }

    /// The page changed or the scene went: close without telling the page.
    func reset() {
        guard let active = current else { return }
        close(active, message: nil)
        clear(active)
    }

    /// `apdu`: sends the list in order. The allow-list for the session's intent decides each one.
    func relay(id: String, session: String, apdus: [String]) {
        guard let active = current, let tag = active.tag, active.sessionId == session else { return }
        guard !active.relaying else {
            Log.bridge.error("tagSession.relayBusy")
            emitter.emit(["event": "apdu", "id": id, "session": session, "responses": [String](), "refused": "APDU_REFUSED"])
            return
        }
        active.relaying = true
        Task { @MainActor [weak self] in await self?.run(active, tag, id: id, apdus: apdus) }
    }

    private func run(_ active: Active, _ tag: HeldTag, id: String, apdus: [String]) async {
        var responses: [String] = []
        var refused = false
        for apdu in apdus {
            guard current === active else { return }
            if let expiresAt = active.request.expiresAt, clock.nowMs >= expiresAt { expire(active); return }
            var options = ApduAllowList.Options()
            options.type4 = active.gate
            guard ApduAllowList.isAllowed(apdu, intent: active.request.intent, options: options),
                  let bytes = ApduAllowList.bytes(apdu) else {
                Log.bridge.error("tagSession.apduRefused")
                refused = true
                break
            }
            do {
                let answer = try await tag.transceive(bytes)
                guard current === active else { return }
                let hex = ApduAllowList.hex(answer)
                responses.append(hex)
                active.gate = Type4.observe(active.gate, apdu: apdu, resp: hex)
                if !Self.statusOk(answer) { break }
            } catch {
                guard current === active else { return }
                Log.bridge.error("tagSession.lost")
                finish(active, closePort: true, message: "Tag lost.")
                return
            }
        }
        active.relaying = false
        var event: [String: Any] = ["event": "apdu", "id": id, "session": active.sessionId, "responses": responses]
        if refused { event["refused"] = "APDU_REFUSED" }
        emitter.emit(event)
    }

    /// Stops at the first status word outside `9000` and `9100`.
    private static func statusOk(_ answer: [UInt8]) -> Bool {
        guard answer.count >= 2 else { return false }
        let sw = (Int(answer[answer.count - 2]) << 8) | Int(answer[answer.count - 1])
        return sw == 0x9000 || sw == 0x9100
    }

    private func expire(_ active: Active) {
        guard current === active else { return }
        finish(active, closePort: true, message: "Timed out.")
    }

    /// Ends the session and tells the page: `tagLost` for a held tag, `cancelled` before one was found.
    private func finish(_ active: Active, closePort: Bool, message: String? = nil) {
        if closePort { close(active, message: message) }
        let held = active.tag != nil
        let session = active.sessionId
        clear(active)
        emitter.emit(held ? ["event": "tagLost", "session": session] : ["event": "cancelled"])
    }

    private func close(_ active: Active, message: String?) {
        active.timers.forEach { $0.cancel() }
        active.timers = []
        active.port.invalidate(message: message)
    }

    private func clear(_ active: Active) {
        active.timers.forEach { $0.cancel() }
        guard current === active else { return }
        current = nil
        onActiveChange(false)
    }
}
