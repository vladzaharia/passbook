import Foundation

/// One APDU exchange, whatever carries it (TKSmartCard, BLE).
@MainActor
protocol SpikeTransmitter {
    func transmit(_ apdu: Data) async throws -> Data
}

/// The read-only probes, shared by the USB and BLE transports.
@MainActor
enum SpikeSequences {
    private static func send(_ apdu: Data, _ label: String, _ t: SpikeTransmitter, _ log: SpikeLog) async -> Data? {
        log.add(.tx, "\(label) \(SpikeLog.hex(apdu))")
        do {
            let r = try await t.transmit(apdu)
            log.add(.rx, "\(label) \(SpikeLog.hex(r)) \(SpikeApdu.describe(r))")
            return r
        } catch {
            log.add(.error, "\(label) failed: \(error)")
            return nil
        }
    }

    /// `FF CA 00 00 00`, then a type 2 read (`FF B0`, then the `FF 00` pass-through form).
    static func uidAndType2(_ t: SpikeTransmitter, _ log: SpikeLog) async {
        if let r = await send(SpikeApdu.getUid, "GET_UID", t, log) {
            log.add(.result, SpikeApdu.isSuccess(r) ? "UID \(SpikeLog.hex(SpikeApdu.payload(r)))" : "UID not returned")
        }
        if let r = await send(SpikeApdu.type2Pages0to15, "T2_READ_FFB0 p0-3", t, log) {
            log.add(.result, SpikeApdu.isSuccess(r) ? "FF B0 read ok (\(r.count - 2) B)" : "FF B0 refused")
        }
        if let r = await send(SpikeApdu.type2PassThroughRead, "T2_READ_PASSTHROUGH", t, log) {
            log.add(.result, SpikeApdu.isSuccess(r) ? "FF 00 pass-through ok" : "FF 00 pass-through refused (G9 floor?)")
        }
    }

    /// ISO select of the NDEF application and a plain read of the NDEF file. No authentication.
    static func type4Ndef(_ t: SpikeTransmitter, _ log: SpikeLog) async {
        guard let app = await send(SpikeApdu.selectNdefApp, "T4_SELECT_APP", t, log), SpikeApdu.isSuccess(app) else {
            log.add(.result, "NDEF application not selected")
            return
        }
        if let cc = await send(SpikeApdu.selectCcFile, "T4_SELECT_CC", t, log), SpikeApdu.isSuccess(cc) {
            _ = await send(SpikeApdu.readCc, "T4_READ_CC", t, log)
        }
        guard let file = await send(SpikeApdu.selectNdefFile, "T4_SELECT_NDEF", t, log), SpikeApdu.isSuccess(file),
              let len = await send(SpikeApdu.readNdefLength, "T4_READ_NLEN", t, log), SpikeApdu.isSuccess(len),
              SpikeApdu.payload(len).count == 2 else {
            log.add(.result, "NDEF file not read")
            return
        }
        let n = Int(SpikeApdu.payload(len)[0]) << 8 | Int(SpikeApdu.payload(len)[1])
        var message = Data()
        var offset = 2
        while message.count < n {
            let take = min(0xF0, n - message.count)
            guard let part = await send(SpikeApdu.readBinary(offset: offset, length: take), "T4_READ_NDEF@\(offset)", t, log),
                  SpikeApdu.isSuccess(part) else { log.add(.result, "NDEF read stopped at \(offset)"); return }
            message.append(SpikeApdu.payload(part))
            offset += take
        }
        log.add(.result, "NDEF \(n) B: \(SpikeLog.hex(message))")
        if let url = SpikeApdu.ndefUri(message) { log.add(.result, "NDEF URL \(url)") }
    }
}
