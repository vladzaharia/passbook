import GameController
import XCTest
@testable import PassBookScanner

@MainActor
final class ReaderExclusivityTests: XCTestCase {
    func testNoWriteAllowsAReadWhenNoSheetIsUp() {
        let state = ReaderExclusivity()
        XCTAssertFalse(state.isWriting)
        XCTAssertTrue(state.allowsTagRead(sheetOpen: false))
        XCTAssertFalse(state.allowsTagRead(sheetOpen: true))
    }

    func testAWriteOnAnyTransportRefusesReads() {
        for transport in [SessionTransport.builtin, .usb, .bluetooth] {
            var state = ReaderExclusivity()
            state.setWriting(transport, true)
            XCTAssertTrue(state.isWriting(transport))
            XCTAssertFalse(state.allowsTagRead(sheetOpen: false))
            state.setWriting(transport, false)
            XCTAssertTrue(state.allowsTagRead(sheetOpen: false))
        }
    }

    func testReadsStayRefusedUntilEveryWriteEnds() {
        var state = ReaderExclusivity()
        state.setWriting(.usb, true)
        state.setWriting(.bluetooth, true)
        state.setWriting(.usb, false)
        XCTAssertFalse(state.allowsTagRead(sheetOpen: false))
        state.setWriting(.bluetooth, false)
        XCTAssertTrue(state.allowsTagRead(sheetOpen: false))
    }

    /// N4: a Core NFC sheet closing, or the shell stopping, never clears or sets an external transport's state.
    func testTheSheetLifecycleLeavesAnExternalTransportAlone() {
        let hardware = ScannerHardware()
        hardware.setExternalWriting(.bluetooth, true)
        hardware.setNFCReading(true)
        hardware.stop()
        hardware.tagSessionActive = true
        hardware.tagSessionActive = false
        XCTAssertTrue(hardware.exclusivity.isWriting(.bluetooth))
        XCTAssertTrue(hardware.tagReading)
        hardware.setExternalWriting(.bluetooth, false)
        XCTAssertFalse(hardware.tagReading)
    }

    func testAPageStartClearsExternalWrites() {
        let hardware = ScannerHardware()
        hardware.setExternalWriting(.usb, true)
        hardware.clearExternalWriting()
        XCTAssertFalse(hardware.tagReading)
    }

    /// N1: a hardware keyboard connecting or going away re-sends capabilities through `onChange`.
    func testKeyboardConnectAndDisconnectPushCapabilities() async {
        let hardware = ScannerHardware()
        var changes = 0
        hardware.onChange = { changes += 1 }
        for name in [NSNotification.Name.GCKeyboardDidConnect, .GCKeyboardDidDisconnect] {
            NotificationCenter.default.post(name: name, object: nil)
        }
        for _ in 0..<50 where changes < 2 { try? await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(changes, 2)
        let keyboard = hardware.capabilities["keyboard"] as? [String: Any]
        XCTAssertEqual(keyboard?["connectionObservable"] as? Bool, true)
        let nfc = hardware.capabilities["nfc"] as? [String: Any]
        XCTAssertEqual(nfc?["continuous"] as? Bool, false)
    }
}
