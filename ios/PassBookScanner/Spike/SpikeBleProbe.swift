#if DEBUG
@preconcurrency import CoreBluetooth
import Foundation

/// NR-S1 spike, D3: CoreBluetooth against the ACR1555U. Debug only. Reads and the one mode read; no
/// authentication, no key commands.
@MainActor
final class SpikeBleProbe: NSObject {
    private let log: SpikeLog
    private var central: CBCentralManager!
    private var peripheral: CBPeripheral?
    private var seen: [UUID: CBPeripheral] = [:]
    private var chars: [CBCharacteristic] = []
    private var smartCard: [CBCharacteristic] { chars.filter { $0.uuid.uuidString.uppercased().hasPrefix("0000397") } }
    private var lenOrder: SpikeLenOrder = .bigEndian
    private var seq: UInt8 = 0
    private var assembler = SpikeFrameAssembler()
    private var rxFrames: [Data] = []
    private var rxWaiter: CheckedContinuation<Data?, Never>?
    private var notifyWaiters: [CBUUID: CheckedContinuation<NSError?, Never>] = [:]
    private var readWaiters: [CBUUID: CheckedContinuation<NSError?, Never>] = [:]
    private var connectWaiter: CheckedContinuation<Bool, Never>?
    private var discoverWaiter: CheckedContinuation<Void, Never>?
    private var pendingServices = 0
    private(set) var lastNotifyError: NSError?
    private(set) var lastNotifyOk = false
    private var writeChar: CBCharacteristic?
    private var notifyChar: CBCharacteristic?
    private var writesWithoutResponse = false

    init(log: SpikeLog) {
        self.log = log
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    // MARK: scan and connect

    func scanAndConnect(prefix: String = "ACR") async {
        guard central.state == .poweredOn else {
            log.add(.error, "Bluetooth state=\(Self.stateName(central.state)) (allow Bluetooth for the app, and switch it on)")
            return
        }
        seen.removeAll()
        log.add(.info, "scan 8 s for names starting '\(prefix)' (all devices listed)")
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        try? await Task.sleep(nanoseconds: 8_000_000_000)
        central.stopScan()
        let match = seen.values.first { ($0.name ?? "").uppercased().hasPrefix(prefix) }
        guard let match else {
            log.add(.error, "no device named \(prefix)*; is the reader on and not connected to another phone?")
            return
        }
        await connect(match)
    }

    private func connect(_ p: CBPeripheral) async {
        peripheral = p
        p.delegate = self
        log.add(.info, "connect \(p.name ?? "?") \(p.identifier)")
        let ok: Bool = await withCheckedContinuation { cont in
            connectWaiter = cont
            central.connect(p)
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                if let w = self?.connectWaiter { self?.connectWaiter = nil; w.resume(returning: false) }
            }
        }
        log.add(ok ? .result : .error, ok ? "connected" : "connect failed or timed out (20 s)")
    }

    // MARK: GATT dump (G1, G2 inputs, MTU)

    func dump() async {
        guard let p = peripheral, p.state == .connected else { log.add(.error, "not connected"); return }
        chars.removeAll()
        pendingServices = 0
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            discoverWaiter = cont
            p.discoverServices(nil)
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 10_000_000_000)
                if let w = self?.discoverWaiter { self?.discoverWaiter = nil; w.resume() }
            }
        }
        for s in p.services ?? [] {
            log.add(.info, "service \(s.uuid.uuidString) primary=\(s.isPrimary)")
            for c in s.characteristics ?? [] {
                log.add(.info, "  char \(c.uuid.uuidString) props=\(Self.props(c.properties))")
            }
        }
        if let s = p.services?.first(where: { ($0.characteristics ?? []).contains { $0.uuid.uuidString.uppercased().hasPrefix("0000397") } }) {
            log.gate("G1", "service UUID \(s.uuid.uuidString)")
        } else {
            log.gate("G1", "NOT FOUND: no service holds the 0000397x characteristics")
        }
        log.add(.result, "MTU: maxWrite withResponse=\(p.maximumWriteValueLength(for: .withResponse)) withoutResponse=\(p.maximumWriteValueLength(for: .withoutResponse))")
        pickChannel()
        for uuid in ["2A24", "2A25", "2A26", "2A19"] {
            if let c = chars.first(where: { $0.uuid == CBUUID(string: uuid) }) {
                let err = await read(c)
                log.add(.result, "read \(uuid) = \(c.value.map(Self.text) ?? "-") err=\(err.map(Self.errText) ?? "none")")
            }
        }
    }

    private func pickChannel() {
        let sc = smartCard
        writeChar = sc.first { $0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse) }
        notifyChar = sc.first { $0.properties.contains(.notify) || $0.properties.contains(.indicate) }
        writesWithoutResponse = !(writeChar?.properties.contains(.write) ?? true)
        log.add(.info, "chosen by properties: write=\(writeChar?.uuid.uuidString ?? "-") notify=\(notifyChar?.uuid.uuidString ?? "-") (the manual contradicts itself on which is which)")
    }

    // MARK: G3

    /// CCCD write on each notify/indicate smart-card characteristic and a read on each readable one. Run it unbonded
    /// (forget the reader in Settings first), then again after pairing and after a reconnect.
    func g3Probe(_ label: String) async {
        guard peripheral?.state == .connected, !smartCard.isEmpty else { log.add(.error, "connect and dump first"); return }
        log.add(.info, "G3 probe [\(label)]: watch for the iOS pairing dialog and answer 'dialog shown' below")
        lastNotifyError = nil
        lastNotifyOk = true
        for c in smartCard {
            let started = Date()
            if c.properties.contains(.read) {
                let err = await read(c)
                log.add(.result, "[\(label)] read \(c.uuid.uuidString): err=\(err.map(Self.errText) ?? "none") after \(Self.ms(started))")
            }
            if c.properties.contains(.notify) || c.properties.contains(.indicate) {
                let t0 = Date()
                let err: NSError? = await withCheckedContinuation { cont in
                    notifyWaiters[c.uuid] = cont
                    peripheral?.setNotifyValue(true, for: c)
                    Task { @MainActor [weak self] in
                        try? await Task.sleep(nanoseconds: 40_000_000_000)
                        if let w = self?.notifyWaiters.removeValue(forKey: c.uuid) { w.resume(returning: NSError(domain: "spike", code: -1, userInfo: [NSLocalizedDescriptionKey: "timeout 40 s"])) }
                    }
                }
                if let err { lastNotifyError = err; lastNotifyOk = false }
                log.add(.result, "[\(label)] CCCD write \(c.uuid.uuidString): \(err.map(Self.errText) ?? "ok") after \(Self.ms(t0)) isNotifying=\(c.isNotifying)")
            }
        }
        if let e = lastNotifyError, [5, 15].contains(e.code) {
            log.gate("G3", "[\(label)] ENCRYPTION REQUIRED: CCCD write refused with ATT error \(e.code) (PASS)")
        } else if lastNotifyError != nil {
            log.gate("G3", "[\(label)] INCONCLUSIVE: CCCD write failed with \(Self.errText(lastNotifyError!))")
        } else {
            log.add(.info, "[\(label)] CCCD writes succeeded: answer 'dialog shown' or 'no dialog' to settle G3")
        }
    }

    /// The owner's observation after a probe that succeeded: iOS only shows its pairing dialog when the
    /// characteristic needs encryption, so a dialog then success is a pass and silent success while unbonded is a fail.
    func recordDialog(shown: Bool, unbonded: Bool) {
        switch (unbonded, shown, lastNotifyOk) {
        case (true, true, true): log.gate("G3", "PASS: pairing dialog appeared, then notify enabled (encryption required)")
        case (true, false, true): log.gate("G3", "FAIL: notify enabled on an unbonded link with no pairing (accepts unencrypted)")
        case (false, _, true): log.gate("G3", "bonded link: notify enabled" + (shown ? " (dialog shown again: check Settings for the bond)" : ""))
        default: log.gate("G3", "INCONCLUSIVE: notify did not enable (see error above)")
        }
    }

    func reconnectAndProbe() async {
        guard let p = peripheral else { log.add(.error, "no peripheral"); return }
        log.add(.info, "reconnect: cancel, wait 2 s, connect, rediscover, G3 probe again (BLESA case)")
        central.cancelPeripheralConnection(p)
        try? await Task.sleep(nanoseconds: 2_000_000_000)
        await connect(p)
        await dump()
        await g3Probe("after reconnect")
    }

    // MARK: CCID exchange (G2, mode, battery, ATR, FF CA)

    func ccidExchange() async {
        guard peripheral?.state == .connected, let nc = notifyChar, writeChar != nil else { log.add(.error, "connect, dump and probe G3 first"); return }
        if !nc.isNotifying { log.add(.error, "notifications are not on; run the G3 probe first") ; return }
        for order in SpikeLenOrder.allCases {
            log.add(.info, "GetSlotStatus with len order \(order.rawValue)")
            lenOrder = order
            let reply = await exchange(SpikeCcid.slotStatus(seq: nextSeq()), label: "SLOT_STATUS \(order.rawValue)")
            if let r = reply, !SpikeBleFrame.parseEither(r).isEmpty {
                let ok = SpikeBleFrame.parseEither(r).map { $0.0.rawValue }
                log.gate("G2", "reader answered len order \(order.rawValue); its reply parses as \(ok)")
            } else {
                log.add(.result, "no valid reply for \(order.rawValue)")
            }
        }
        _ = await exchange(SpikeCcid.escape(SpikeCcid.reader(0x77), seq: nextSeq()), label: "E0 00 00 77 00 (mode)")
        _ = await exchange(SpikeCcid.escape(SpikeCcid.reader(0x52), seq: nextSeq()), label: "E0 00 00 52 00 (battery)")
        _ = await exchange(SpikeCcid.powerOn(seq: nextSeq()), label: "POWER_ON (ATR)")
        _ = await exchange(SpikeCcid.xfrBlock(SpikeApdu.getUid, seq: nextSeq()), label: "XFR FF CA 00 00 00")
    }

    func ntag424() async {
        guard notifyChar?.isNotifying == true else { log.add(.error, "notifications are not on; run the G3 probe first"); return }
        _ = await exchange(SpikeCcid.powerOn(seq: nextSeq()), label: "POWER_ON")
        await SpikeSequences.type4Ndef(BleTransmitter(probe: self), log)
    }

    @MainActor private struct BleTransmitter: SpikeTransmitter {
        let probe: SpikeBleProbe
        func transmit(_ apdu: Data) async throws -> Data {
            try await probe.xfr(apdu)
        }
    }

    fileprivate func xfr(_ apdu: Data) async throws -> Data {
        guard let frame = await exchange(SpikeCcid.xfrBlock(apdu, seq: nextSeq()), label: "XFR", quiet: true),
              let parsed = SpikeBleFrame.parseEither(frame).first?.1, parsed.message.count >= 10, parsed.message[0] == 0x80 else {
            throw NSError(domain: "spike", code: -2, userInfo: [NSLocalizedDescriptionKey: "no DataBlock reply"])
        }
        return Data(parsed.message.dropFirst(10))
    }

    private func nextSeq() -> UInt8 { seq &+= 1; return seq }

    /// Sends one CCID message in a frame (chunked at the write size) and waits for a frame that is not a card notification.
    private func exchange(_ ccid: Data, label: String, quiet: Bool = false) async -> Data? {
        guard let p = peripheral, let w = writeChar else { return nil }
        let frame = SpikeBleFrame(slot: 0, auth: 0x00, hostSeq: seq, readerSeq: 0, message: ccid).encode(lenOrder)
        if !quiet { log.add(.tx, "\(label) frame \(SpikeLog.hex(frame))") }
        assembler.reset()
        rxFrames.removeAll()
        let type: CBCharacteristicWriteType = writesWithoutResponse ? .withoutResponse : .withResponse
        for chunk in SpikeBleFrame.chunks(frame, size: max(20, p.maximumWriteValueLength(for: type))) {
            p.writeValue(chunk, for: w, type: type)
            if type == .withoutResponse { try? await Task.sleep(nanoseconds: 30_000_000) }
        }
        let reply: Data? = await withCheckedContinuation { cont in
            rxWaiter = cont
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                if let w = self?.rxWaiter { self?.rxWaiter = nil; w.resume(returning: nil) }
            }
        }
        if let reply {
            let parsed = SpikeBleFrame.parseEither(reply).map { "\($0.0.rawValue) auth=\(String(format: "%02X", $0.1.auth)) msg=\(SpikeCcid.describe($0.1.message.first ?? 0)) \(SpikeLog.hex($0.1.message))" }
            if !quiet { log.add(.rx, "\(label) reply \(SpikeLog.hex(reply)) parsed: \(parsed)") }
        } else if !quiet {
            log.add(.error, "\(label): no reply in 5 s")
        }
        return reply
    }

    // MARK: helpers

    private func read(_ c: CBCharacteristic) async -> NSError? {
        await withCheckedContinuation { cont in
            readWaiters[c.uuid] = cont
            peripheral?.readValue(for: c)
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 40_000_000_000)
                if let w = self?.readWaiters.removeValue(forKey: c.uuid) { w.resume(returning: NSError(domain: "spike", code: -1, userInfo: [NSLocalizedDescriptionKey: "timeout 40 s"])) }
            }
        }
    }

    static func ms(_ since: Date) -> String { String(format: "%.0f ms", Date().timeIntervalSince(since) * 1000) }
    static func errText(_ e: NSError) -> String { "\(e.domain)#\(e.code) \(e.localizedDescription)" }
    static func text(_ d: Data) -> String { String(data: d, encoding: .utf8).map { "\"\($0)\" [\(SpikeLog.hex(d))]" } ?? SpikeLog.hex(d) }

    static func props(_ p: CBCharacteristicProperties) -> String {
        let names: [(CBCharacteristicProperties, String)] = [
            (.broadcast, "broadcast"), (.read, "read"), (.writeWithoutResponse, "writeNoResp"), (.write, "write"),
            (.notify, "notify"), (.indicate, "indicate"), (.authenticatedSignedWrites, "signedWrite"),
            (.extendedProperties, "ext"), (.notifyEncryptionRequired, "notifyEncReq"), (.indicateEncryptionRequired, "indicateEncReq"),
        ]
        return names.filter { p.contains($0.0) }.map { $0.1 }.joined(separator: ",")
    }

    static func stateName(_ s: CBManagerState) -> String {
        switch s {
        case .unknown: return "unknown"
        case .resetting: return "resetting"
        case .unsupported: return "unsupported"
        case .unauthorized: return "unauthorized"
        case .poweredOff: return "poweredOff"
        case .poweredOn: return "poweredOn"
        @unknown default: return "?"
        }
    }

    func disconnect() {
        if let p = peripheral { central.cancelPeripheralConnection(p) }
    }
}

extension SpikeBleProbe: @preconcurrency CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        log.add(.info, "Bluetooth state \(Self.stateName(central.state))")
    }

    func centralManager(_ central: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard seen[p.identifier] == nil else { return }
        seen[p.identifier] = p
        let services = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID])?.map(\.uuidString) ?? []
        log.add(.info, "found \(p.name ?? advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? "(no name)") id=\(p.identifier) rssi=\(RSSI) adv services=\(services)")
    }

    func centralManager(_ central: CBCentralManager, didConnect p: CBPeripheral) {
        if let w = connectWaiter { connectWaiter = nil; w.resume(returning: true) }
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        log.add(.error, "didFailToConnect \(error.map { "\($0)" } ?? "")")
        if let w = connectWaiter { connectWaiter = nil; w.resume(returning: false) }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        log.add(.info, "disconnected \(error.map { "\($0)" } ?? "")")
    }
}

extension SpikeBleProbe: @preconcurrency CBPeripheralDelegate {
    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        if let error { log.add(.error, "discoverServices: \(error)") }
        let services = p.services ?? []
        pendingServices = services.count
        if services.isEmpty, let w = discoverWaiter { discoverWaiter = nil; w.resume() }
        for s in services { p.discoverCharacteristics(nil, for: s) }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        if let error { log.add(.error, "discoverCharacteristics \(service.uuid): \(error)") }
        chars.append(contentsOf: service.characteristics ?? [])
        pendingServices -= 1
        if pendingServices <= 0, let w = discoverWaiter { discoverWaiter = nil; w.resume() }
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        notifyWaiters.removeValue(forKey: c.uuid)?.resume(returning: error as NSError?)
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        if let w = readWaiters.removeValue(forKey: c.uuid) { w.resume(returning: error as NSError?); return }
        guard let value = c.value else { return }
        log.add(.rx, "notify \(c.uuid.uuidString) \(SpikeLog.hex(value))")
        if let whole = assembler.feed(value) {
            let isNotification = SpikeBleFrame.parseEither(whole).first.map { [0x50, 0x52].contains($0.1.message.first ?? 0) } ?? false
            if isNotification { return }
            if let w = rxWaiter { rxWaiter = nil; w.resume(returning: whole) }
        }
    }
}
#endif
