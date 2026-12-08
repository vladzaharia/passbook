import Foundation

/// Which transports have a tag write or keying open. A `tagRead` sheet is refused while any does, so a read never
/// competes with a write for the card or the sheet. The built-in session machine reports through
/// `ScannerHardware.tagSessionActive`; an external transport (USB, Bluetooth) reports through `setWriting`.
struct ReaderExclusivity: Equatable {
    private var writing: Set<SessionTransport> = []

    var isWriting: Bool { !writing.isEmpty }

    mutating func setWriting(_ transport: SessionTransport, _ active: Bool) {
        if active { writing.insert(transport) } else { writing.remove(transport) }
    }

    func isWriting(_ transport: SessionTransport) -> Bool { writing.contains(transport) }

    /// A `tagRead` or `nfcRead` may open the sheet only when no write or keying is open and no sheet is up.
    func allowsTagRead(sheetOpen: Bool) -> Bool { !isWriting && !sheetOpen }
}
