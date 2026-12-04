#if DEBUG
@preconcurrency import CryptoTokenKit
import Foundation

/// NR-S1 spike, D1/D2: TKSmartCard over USB-C. Debug only.
@MainActor
final class SpikeUsbProbe {
    private let log: SpikeLog
    private var observers: [NSKeyValueObservation] = []

    init(log: SpikeLog) { self.log = log }

    @MainActor private struct Card: SpikeTransmitter {
        let card: TKSmartCard
        func transmit(_ apdu: Data) async throws -> Data { try await card.transmit(apdu) }
    }

    /// Slot manager, slot list, state and ATR of every slot. Also watches state changes until the next call.
    func listSlots() async {
        observers.removeAll()
        guard let manager = TKSmartCardSlotManager.default else {
            log.add(.error, "TKSmartCardSlotManager.default is nil")
            log.gate("G4", "NO: no slot manager (nil). Note the OS version, device, and whether an entitlement is missing")
            return
        }
        let names = manager.slotNames
        log.add(.info, "slot manager present; slotNames=\(names)")
        if names.isEmpty { log.gate("G4", "NO SLOTS: manager exists, reader not listed (hub? cable? reader mode?)") }
        for name in names {
            guard let slot = await manager.getSlot(withName: name) else {
                log.add(.error, "getSlot(\(name)) returned nil")
                continue
            }
            describe(slot)
            observers.append(slot.observe(\.state, options: [.new]) { [weak self] slot, _ in
                Task { @MainActor in self?.log.add(.info, "state change \(slot.name): \(Self.stateName(slot.state))") }
            })
        }
    }

    private func describe(_ slot: TKSmartCardSlot) {
        log.add(.info, "slot '\(slot.name)' state=\(Self.stateName(slot.state)) maxInput=\(slot.maxInputLength) maxOutput=\(slot.maxOutputLength)")
        if let atr = slot.atr {
            log.add(.result, "ATR \(SpikeLog.hex(atr.bytes))")
        } else {
            log.add(.info, "slot '\(slot.name)': no ATR (no card, or not powered)")
        }
    }

    static func stateName(_ state: TKSmartCardSlot.State) -> String {
        switch state {
        case .missing: return "missing"
        case .empty: return "empty"
        case .probing: return "probing"
        case .muteCard: return "muteCard"
        case .validCard: return "validCard"
        @unknown default: return "unknown(\(state.rawValue))"
        }
    }

    /// Runs the UID, type 2 and type 4 NDEF probes on each slot that holds a valid card.
    func readCards(includeNdef: Bool = true) async {
        guard let manager = TKSmartCardSlotManager.default else {
            log.add(.error, "no slot manager")
            return
        }
        var any = false
        for name in manager.slotNames {
            guard let slot = await manager.getSlot(withName: name) else { continue }
            describe(slot)
            guard slot.state == .validCard, let card = slot.makeSmartCard() else {
                log.add(.info, "slot '\(name)': no valid card, skipped (put a tag on the reader)")
                continue
            }
            any = true
            do {
                let began = try await card.beginSession()
                log.add(.info, "beginSession(\(name)) -> \(began) protocol=\(card.currentProtocol.rawValue)")
                guard began else { continue }
                let t = Card(card: card)
                await SpikeSequences.uidAndType2(t, log)
                if includeNdef { await SpikeSequences.type4Ndef(t, log) }
                card.endSession()
            } catch {
                log.add(.error, "session on '\(name)' failed: \(error)")
            }
        }
        log.gate("G4", any ? "YES: a contactless slot read on this OS (see APDU results above)" : "UNKNOWN: no slot held a valid card")
    }
}
#endif
