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
    /// Milliseconds on a clock the user cannot set; only differences mean anything.
    var monotonicMs: Int { get }
    func after(ms: Int, _ action: @escaping @MainActor () -> Void) -> TagSessionTimer
}

/// The system NFC sheet.
@MainActor
protocol TagSessionPort: AnyObject {
    func begin()
    func restartPolling()
    func invalidate(message: String?)
    /// The sheet's text while a write runs.
    func setAlert(_ message: String)
}

extension TagSessionPort {
    func setAlert(_ message: String) {}
}

/// One connected tag. `transceive` is one ISO 7816 exchange; the answer carries its status word.
@MainActor
protocol HeldTag: AnyObject {
    var read: TagReadResult { get }
    func transceive(_ apdu: [UInt8]) async throws -> [UInt8]
    /// One raw Type 2 frame (`NFCMiFareTag.sendMiFareCommand`); the answer has no status word.
    func sendType2(_ frame: [UInt8]) async throws -> [UInt8]
    /// NDEF state of the held tag (Types 3, 4 and 5).
    func ndefInfo() async throws -> NdefInfo
    func writeNDEF(_ records: [NdefRecordBytes]) async throws
    /// Makes the NDEF area read-only for good.
    func writeLock() async throws
    /// The tag read again after a write; nil when it cannot be described.
    func readBack() async throws -> TagReadResult?
}

struct NdefInfo: Equatable, Sendable {
    enum State: Sendable { case notSupported, readOnly, readWrite }
    let state: State
    let capacity: Int
}

/// Why a write or lock failed, as the tag reported it.
enum TagWriteError: Error { case readOnly, tooSmall, lost, unsupported }

extension HeldTag {
    func sendType2(_ frame: [UInt8]) async throws -> [UInt8] { throw TagTransportError.unsupported }
    func ndefInfo() async throws -> NdefInfo { throw TagWriteError.unsupported }
    func writeNDEF(_ records: [NdefRecordBytes]) async throws { throw TagWriteError.unsupported }
    func writeLock() async throws { throw TagWriteError.unsupported }
    func readBack() async throws -> TagReadResult? { throw TagWriteError.unsupported }
}

/// What the port reports back.
@MainActor
protocol TagSessionEvents: AnyObject {
    /// Exactly one tag was found and connected.
    func portDetected(_ tag: HeldTag)
    /// The sheet is gone: cancelled, timed out, system-ended or the tag was refused.
    func portEnded()
}

/// A frame the transport could not build or send. The page hears a refusal, not a lost tag.
enum TagTransportError: Error { case malformed, unsupported }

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
    /// `write` only: a request that only narrows; the level is the verified hold's (`TagLock.effective`).
    var lock = false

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
        var request = TagSessionRequest(id: id, prompt: prompt, timeoutMs: timeoutMs, intent: intent, hold: hold, expiresAt: expiresAt)
        request.lock = intent == .write && body["lock"] as? Bool == true
        return .success(request)
    }
}

@MainActor
final class TagSessionMachine: TagSessionEvents {
    enum Start { case started, busy, unavailable }

    enum RelayKind { case apdu, command, write }

    final class Active {
        let request: TagSessionRequest
        let port: TagSessionPort
        /// The hold window's end on the monotonic clock, fixed at arm.
        var deadlineMs: Int?
        var tag: HeldTag?
        var sessionId = ""
        var gate = Type4Gate()
        /// The last AES authentication challenge the card issued; judged against each AuthenticateEV2First part two.
        var challenge: Ev2ZeroKey.Pending?
        /// The `apdu` op in flight and its answers so far. Every op is answered exactly once.
        var relayId: String?
        var relayKind = RelayKind.apdu
        /// Type 2 write context, set on the first `tagCommand`: the chip the app identified itself, the CC size and page 3 as read.
        var type2: Type2Context?
        var page3: [UInt8] = []
        var responses: [String] = []
        var timers: [TagSessionTimer] = []
        /// What the session may do: `read` until a hold is verified, then the hold's intent.
        var intent = ReaderIntent.read
        var verdict: HoldVerdict?
        /// The first hold id the session named, verified or not; it fixes the session.
        var holdId: String?
        var holdBusy = false
        /// The last answer was `91AF` to GetVersion (or its continuation).
        var versionPending = false
        /// Blank-hold `90 71` frames sent this session, and whether the lift was spent. Never reset by a re-fetch.
        var authCount = 0
        /// The one-frame zero-key lift (`blank-keying.md` §5): set from a natively verified `blank` hold that carries a
        /// bind, spent by the part 2 it names. It belongs to this session and survives a re-fetch of the same hold.
        var lift: BlankLift?
        var expired = false

        init(request: TagSessionRequest, port: TagSessionPort) {
            self.request = request
            self.port = port
        }
    }

    let emitter: BridgeEmitter
    let clock: TagSessionClock
    private let makePort: (TagSessionRequest, TagSessionEvents) -> TagSessionPort?
    private let newSessionId: () -> String
    private let onActiveChange: (Bool) -> Void
    private let recordEnabled: () -> Bool
    var current: Active?
    /// Where holds come from. Nil means no hold ever verifies.
    let holds: HoldFetching?
    /// The reader this machine drives. The lift is refused on Bluetooth, whatever the hold or the page says.
    let transport: SessionTransport

    var isActive: Bool { current != nil }

    /// True when `id` names the live request or its session.
    func isLive(_ id: String) -> Bool { current.map { $0.request.id == id || $0.sessionId == id } ?? false }

    init(emitter: BridgeEmitter, clock: TagSessionClock, makePort: @escaping (TagSessionRequest, TagSessionEvents) -> TagSessionPort?,
         newSessionId: @escaping () -> String = { UUID().uuidString }, onActiveChange: @escaping (Bool) -> Void = { _ in },
         holds: HoldFetching? = nil, transport: SessionTransport = .builtin, recordEnabled: @escaping () -> Bool = { false }) {
        self.holds = holds
        self.transport = transport
        self.emitter = emitter
        self.clock = clock
        self.makePort = makePort
        self.newSessionId = newSessionId
        self.onActiveChange = onActiveChange
        self.recordEnabled = recordEnabled
    }

    func start(_ request: TagSessionRequest) -> Start {
        guard !isActive else { return .busy }
        guard let port = makePort(request, self) else { return .unavailable }
        let active = Active(request: request, port: port)
        active.deadlineMs = request.expiresAt.map { clock.monotonicMs + ($0 - clock.nowMs) }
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

    /// Every window check compares the monotonic clock with the deadline set at arm, so a wall-clock change moves nothing.
    func windowClosed(_ active: Active) -> Bool {
        guard let deadline = active.deadlineMs else { return false }
        return clock.monotonicMs >= deadline
    }

    func portDetected(_ tag: HeldTag) {
        guard let active = current, active.tag == nil else { return }
        if windowClosed(active) { expire(active); return }
        active.tag = tag
        // The gate stays secure unless the probe named a Type 4 tag outside the DESFire family (no chip).
        if tag.read.type == "type4" { active.gate.secure = Self.secureChips.contains(tag.read.chip ?? "") }
        active.sessionId = newSessionId()
        // A hold bounds a write or program from the first tap; a read keeps its sheet timeout until it ends.
        if active.request.intent != .read, let sheet = active.timers.first { sheet.cancel() }
        let read = tag.read.wire(recordEnabled: active.request.intent == .read && recordEnabled())
        emitter.emit(["event": "tagSession", "id": active.request.id, "session": active.sessionId, "tag": read])
        if active.request.intent != .read, let hold = active.request.hold {
            active.holdId = hold
            verifyHold(active, hold: hold, intent: active.request.intent, opId: active.request.id, atStart: true)
        }
    }

    /// `tagSessionHold`: upgrades a `read` (or `program`) session, or fetches the same hold again.
    func upgrade(id: String, session: String, hold: String, intent: ReaderIntent) {
        guard let active = current, active.tag != nil, active.sessionId == session, active.request.intent != .write else {
            Log.bridge.error("tagHold.notRead")
            emitter.emit(["event": "tagHoldFailed", "id": id, "session": session, "code": HoldRefusal.notRead.rawValue])
            return
        }
        if active.verdict != nil, windowClosed(active) {
            holdFailed(active, id: id, .expired)
            return
        }
        if let first = active.holdId, first != hold {
            holdFailed(active, id: id, .unverified)
            return
        }
        active.holdId = hold
        verifyHold(active, hold: hold, intent: intent, opId: id)
    }

    /// Fetches the hold natively and checks it against the held tag's UID. The page's id, intent and expiry are claims.
    private func verifyHold(_ active: Active, hold: String, intent: ReaderIntent, opId: String, atStart: Bool = false) {
        guard let holds, let uid = active.tag?.read.uid, !active.holdBusy else {
            holdFailed(active, id: opId, .unverified)
            return
        }
        active.holdBusy = true
        Task { @MainActor [weak self] in
            let doc = await holds.fetch(id: hold, uid: uid)
            guard let self, self.current === active else { return }
            active.holdBusy = false
            let now = self.clock.nowMs
            guard let doc else { self.holdFailed(active, id: opId, .unverified, atStart: atStart); return }
            switch TagHoldCheck.verify(doc, id: hold, intent: intent, uid: uid, nowMs: now) {
            case .failure(let refusal): self.holdFailed(active, id: opId, refusal, atStart: atStart)
            case .success(let verdict):
                if let old = active.verdict {
                    // A repeat may add a bind, never change the purpose or the bind.
                    guard old.purpose == verdict.purpose, old.bind == nil || old.bind?.sameAs(verdict.bind) == true else {
                        self.holdFailed(active, id: opId, .unverified)
                        return
                    }
                }
                self.arm(active, verdict, intent: intent, nowMs: now)
                self.setLift(active, verdict, holdId: hold)
                self.emitter.emit(["event": "tagSessionHold", "id": opId, "session": active.sessionId, "intent": intent.rawValue,
                                   "lock": verdict.lock.rawValue, "expiresAt": verdict.expiresAt])
            }
        }
    }

    /// The verified window replaces every claimed one, on the monotonic clock.
    private func arm(_ active: Active, _ verdict: HoldVerdict, intent: ReaderIntent, nowMs: Int) {
        active.verdict = verdict
        active.intent = intent
        let ahead = verdict.expiresAt - nowMs
        active.deadlineMs = clock.monotonicMs + ahead
        active.timers.forEach { $0.cancel() }
        active.timers = [clock.after(ms: max(ahead, 0)) { [weak self, weak active] in
            guard let self, let active else { return }
            self.expire(active)
        }]
    }

    /// Every refusal in a `read` or `program` session ends it; a `write` session keeps its own behaviour. A hold named at
    /// session start that fails leaves a `read` session (the vectors' rule): its program frames are then refused and end it.
    private func holdFailed(_ active: Active, id: String, _ refusal: HoldRefusal, atStart: Bool = false) {
        Log.bridge.error("tagHold.refused \(refusal.rawValue, privacy: .public)")
        active.holdBusy = false
        emitter.emit(["event": "tagHoldFailed", "id": id, "session": active.sessionId, "code": refusal.rawValue])
        if atStart, active.request.intent == .program { return }
        if active.request.intent != .write { finish(active, closePort: true, message: "Tag refused.") }
    }

    func portEnded() {
        guard let active = current else { return }
        finish(active, closePort: false)
    }

    /// `tagSessionEnd`: the page is done with the tag. While waiting for one the session id is the op id and the end is
    /// quiet (no `tagLost`); once a tag is held only the minted session id matches.
    func end(session: String, message: String?) {
        guard let active = current else { return }
        let matches = active.tag == nil ? active.request.id == session : active.sessionId == session
        guard matches else { return }
        answerRelay(active, refused: true)
        close(active, message: message)
        clear(active)
    }

    /// The page changed or the app went to the background. `notify` tells the page (same page, so it must hear);
    /// a new page is not told.
    func reset(notify: Bool = false) {
        guard let active = current else { return }
        if notify { finish(active, closePort: true); return }
        close(active, message: nil)
        clear(active)
    }

    /// `apdu`: sends the list in order. The allow-list for the session's intent decides each one.
    func relay(id: String, session: String, apdus: [String]) {
        guard let active = current, let tag = active.tag, active.sessionId == session else {
            Log.bridge.error("tagSession.relayStale")
            refuse(id: id, session: session)
            return
        }
        guard active.relayId == nil else {
            // The contract has no separate value for a busy relay: it reads as an allow-list stop.
            Log.bridge.error("tagSession.relayBusy")
            refuse(id: id, session: session)
            return
        }
        active.relayId = id
        active.relayKind = .apdu
        active.responses = []
        Task { @MainActor [weak self] in await self?.run(active, tag, apdus: apdus) }
    }

    private func refuse(id: String, session: String) {
        emitter.emit(["event": "apdu", "id": id, "session": session, "responses": [String](), "refused": "APDU_REFUSED"])
    }

    /// Every early exit goes through `finish`, which answers the op in flight.
    private func run(_ active: Active, _ tag: HeldTag, apdus: [String]) async {
        var refused = false
        for apdu in apdus {
            guard current === active else { return }
            if windowClosed(active) { expire(active); return }
            var options = ApduAllowList.Options()
            options.type4 = active.gate
            options.versionPending = active.versionPending
            active.versionPending = false
            options.blankUnbound = active.intent == .program && active.verdict?.purpose == .blank && active.verdict?.bind == nil
            // `FF xx` frames are reader pseudo-APDUs: the list allows them, a card never gets them.
            guard ApduAllowList.isAllowed(apdu, intent: active.intent, options: options),
                  let bytes = ApduAllowList.bytes(apdu), bytes[0] != 0xFF, authFrameOk(active, apdu, bytes) else {
                Log.bridge.error("tagSession.apduRefused")
                refused = true
                break
            }
            if Ev2ZeroKey.isZeroKeyReply(pending: active.challenge, frame: bytes) {
                // Only the one frame a verified blank hold names goes out; sending it spends the lift.
                guard spendLift(active, bytes) else {
                    Log.bridge.error("tagSession.zeroKeyRefused")
                    finish(active, closePort: true, message: "Tag refused.")
                    return
                }
            }
            do {
                let answer = try await tag.transceive(bytes)
                guard current === active else { return }
                let hex = ApduAllowList.hex(answer)
                active.responses.append(hex)
                let upper = apdu.uppercased()
                active.versionPending = (upper == "9060000000" || upper == "90AF000000") && hex.hasSuffix("91AF")
                active.challenge = Ev2ZeroKey.observe(active.challenge, apdu: bytes, response: answer)
                active.gate = Type4.observe(active.gate, apdu: apdu, resp: hex)
                if !Self.statusOk(answer) { break }
            } catch is TagTransportError {
                guard current === active else { return }
                Log.bridge.error("tagSession.apduUnsendable")
                refused = true
                break
            } catch {
                guard current === active else { return }
                Log.bridge.error("tagSession.lost")
                finish(active, closePort: true, message: "Tag lost.")
                return
            }
        }
        // Every refusal in a `read` or `program` session answers, then ends it (fail closed); a `write` session keeps its own behaviour.
        if refused, active.request.intent != .write {
            finish(active, closePort: true, message: "Tag refused.")
            return
        }
        answerRelay(active, refused: refused)
    }

    /// `90 71` (AuthenticateEV2First) is a program frame. A blank hold allows exactly `9071000002000000`, once before the
    /// lift is spent and four times in all after it (G-8); a rekey or purposeless hold has no count and no keyNo rule.
    private func authFrameOk(_ active: Active, _ apdu: String, _ bytes: [UInt8]) -> Bool {
        guard bytes.count >= 2, bytes[0] == 0x90, bytes[1] == 0x71 else { return true }
        guard active.intent == .program, let verdict = active.verdict else { return false }
        guard verdict.purpose == .blank else { return true }
        guard apdu.uppercased() == "9071000002000000", active.authCount < (active.lift?.spent == true ? 4 : 1) else { return false }
        active.authCount += 1
        return true
    }

    func answerRelay(_ active: Active, refused: Bool) {
        guard let id = active.relayId else { return }
        active.relayId = nil
        switch active.relayKind {
        case .write:
            emitter.emit(["event": "tagWriteFailed", "id": id, "session": active.sessionId, "code": "TAG_LOST"])
            return
        case .command, .apdu: break
        }
        var event: [String: Any] = ["event": active.relayKind == .command ? "tagCommand" : "apdu", "id": id, "session": active.sessionId, "responses": active.responses]
        if refused { event["refused"] = active.expired ? "HOLD_EXPIRED" : "APDU_REFUSED" }
        emitter.emit(event)
    }

    /// Stops at the first status word outside `9000` and `9100`.
    private static func statusOk(_ answer: [UInt8]) -> Bool {
        guard answer.count >= 2 else { return false }
        let sw = (Int(answer[answer.count - 2]) << 8) | Int(answer[answer.count - 1])
        return sw == 0x9000 || sw == 0x9100
    }

    func expire(_ active: Active) {
        guard current === active else { return }
        active.expired = active.verdict != nil
        finish(active, closePort: true, message: "Timed out.")
    }

    /// Ends the session with `tagLost`; before a tag is held its `session` is the request id. A bare `cancelled`
    /// is never sent: the page reads it as "cancel the current op".
    func finish(_ active: Active, closePort: Bool, message: String? = nil) {
        if closePort { close(active, message: message) }
        let session = active.tag != nil ? active.sessionId : active.request.id
        answerRelay(active, refused: true)
        clear(active)
        emitter.emit(["event": "tagLost", "session": session])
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
