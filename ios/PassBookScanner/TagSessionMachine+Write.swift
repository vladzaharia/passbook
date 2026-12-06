import Foundation

// Basic tag writing on the held tag: `tagCommand` (Type 2 frames) and `tagWrite` (NDEF, Types 3, 4 and 5).
// A write needs a `write` session, whose hold window the machine bounds itself. `frames` and `responses` can
// carry a tag password: only codes are logged.

extension TagSessionMachine {
    /// `tagCommand`: sends Type 2 frames in order. Each frame passes the `write` allow-list for the chip the app
    /// identified itself; the page's claim is never used.
    func command(id: String, session: String, frames: [String]) {
        guard let active = current, let tag = active.tag, active.sessionId == session,
              active.intent == .write, active.verdict != nil, active.relayId == nil, tag.read.type == "type2" else {
            Log.bridge.error("tagCommand.refused")
            emitter.emit(["event": "tagCommand", "id": id, "session": session, "responses": [String](), "refused": "APDU_REFUSED"])
            return
        }
        active.relayId = id
        active.relayKind = .command
        active.responses = []
        let lock = TagLock.effective(pageLock: active.request.lock, verdict: active.verdict?.lock ?? .none)
        Task { @MainActor [weak self] in await self?.runCommand(active, tag, frames: frames, lock: lock) }
    }

    static let secureChips: Set<String> = ["ntag424", "desfire"]

    /// `tagWrite`: NDEF records on a Type 3, 4 or 5 tag, an optional permanent lock, then a read-back.
    func write(id: String, session: String, records: Result<[NdefRecordBytes], NdefWrite.Refusal>, lock: Bool) {
        guard let active = current, let tag = active.tag, active.sessionId == session else {
            Log.bridge.error("tagWrite.stale")
            emitter.emit(["event": "tagWriteFailed", "id": id, "session": session, "code": "UNSUPPORTED"])
            return
        }
        guard active.relayId == nil else {
            Log.bridge.error("tagWrite.busy")
            emitter.emit(["event": "tagWriteFailed", "id": id, "session": session, "code": "UNSUPPORTED"])
            return
        }
        if windowClosed(active) { expire(active); return }
        // A Basic write never overwrites a Secure tag's SUN template.
        guard active.intent == .write, ["type3", "type4", "type5"].contains(tag.read.type),
              !Self.secureChips.contains(tag.read.chip ?? ""),
              case .success(let list) = records,
              !lock || active.verdict?.lock == .permanent else {
            Log.bridge.error("tagWrite.refused")
            emitter.emit(["event": "tagWriteFailed", "id": id, "session": session, "code": "UNSUPPORTED"])
            return
        }
        active.relayId = id
        active.relayKind = .write
        active.port.setAlert("Writing. Hold still.")
        Task { @MainActor [weak self] in await self?.runWrite(active, tag, records: list, lock: lock) }
    }

    private func runCommand(_ active: Active, _ tag: HeldTag, frames: [String], lock: TagLock) async {
        var refused = false
        do {
            let context = try await type2Context(active, tag)
            for frame in frames {
                guard current === active else { return }
                if windowClosed(active) { expire(active); return }
                guard ApduAllowList.isType2FrameAllowed(frame, chip: context.chip, ccSize: context.ccSize, lock: lock),
                      let bytes = ApduAllowList.bytes(frame), formatFrameOk(active, bytes) else {
                    Log.bridge.error("tagCommand.refused")
                    refused = true
                    break
                }
                let answer = try await tag.sendType2(bytes)
                guard current === active else { return }
                active.responses.append(ApduAllowList.hex(answer))
                if bytes[0] == 0xA2, answer == [0x0A], bytes[1] == 3 { active.page3 = Array(bytes[2...]) }
                // A one-byte answer other than ACK is a NAK: the write failed, so the run stops there.
                if answer.count == 1 && answer[0] != 0x0A { break }
            }
        } catch is TagTransportError {
            guard current === active else { return }
            Log.bridge.error("tagCommand.unsendable")
            refused = true
        } catch {
            guard current === active else { return }
            Log.bridge.error("tagCommand.lost")
            finish(active, closePort: true, message: "Tag lost.")
            return
        }
        answerRelay(active, refused: refused)
    }

    /// Page 3 is one-time programmable: the format frame goes out only while the app has just read it as zeros.
    private func formatFrameOk(_ active: Active, _ bytes: [UInt8]) -> Bool {
        guard bytes[0] == 0xA2, bytes[1] == 3 else { return true }
        return active.page3 == [0, 0, 0, 0]
    }

    /// The chip from the app's own `GET_VERSION` (in the tag read), the CC size and page 3 from a `READ`.
    private func type2Context(_ active: Active, _ tag: HeldTag) async throws -> Type2Context {
        if let context = active.type2 { return context }
        let chip = tag.read.chip.flatMap(Type2Chip.init(rawValue:)) ?? .unknown
        let page = try await tag.sendType2([0x30, 0x03])
        active.page3 = Array(page.prefix(4))
        let context = Type2Context(chip: chip, ccSize: page.count >= 4 && page[0] == 0xE1 ? Int(page[2]) : nil)
        active.type2 = context
        return context
    }

    private func runWrite(_ active: Active, _ tag: HeldTag, records: [NdefRecordBytes], lock: Bool) async {
        func fail(_ code: String) {
            guard current === active, let id = active.relayId else { return }
            active.relayId = nil
            emitter.emit(["event": "tagWriteFailed", "id": id, "session": active.sessionId, "code": code])
        }
        do {
            let info = try await tag.ndefInfo()
            switch info.state {
            case .notSupported: fail("UNSUPPORTED"); return
            case .readOnly: fail("TAG_READ_ONLY"); return
            case .readWrite: break
            }
            guard NdefWrite.messageSize(records) <= info.capacity else { fail("TAG_TOO_SMALL"); return }
            guard current === active else { return }
            if windowClosed(active) { expire(active); return }
            try await tag.writeNDEF(records)
            if lock { try await tag.writeLock() }
            guard let read = try await tag.readBack() else { fail("TAG_LOST"); return }
            guard current === active, let id = active.relayId else { return }
            active.relayId = nil
            active.port.setAlert("Written.")
            emitter.emit(["event": "tagWritten", "id": id, "session": active.sessionId, "tag": read.wire])
        } catch let error as TagWriteError {
            switch error {
            case .readOnly: fail("TAG_READ_ONLY")
            case .tooSmall: fail("TAG_TOO_SMALL")
            case .unsupported: fail("UNSUPPORTED")
            case .lost: lostDuringWrite(active)
            }
        } catch {
            lostDuringWrite(active)
        }
    }

    private func lostDuringWrite(_ active: Active) {
        guard current === active else { return }
        Log.bridge.error("tagWrite.lost")
        finish(active, closePort: true, message: "Tag lost.")
    }
}
