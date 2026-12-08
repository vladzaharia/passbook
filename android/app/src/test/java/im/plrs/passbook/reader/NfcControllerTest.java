package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.nfc.Tag;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.VasReader;
import java.util.List;
import java.util.function.Consumer;
import org.junit.Test;

public class NfcControllerTest {
    private static final class FakeRadio implements NfcController.Radio {
        boolean available = true;
        int enables, disables;
        @Override public boolean supported() { return true; }
        @Override public boolean available() { return available; }
        @Override public void enable(Consumer<Tag> found, int flags, int presenceDelayMs) { enables++; }
        @Override public void disable() { disables++; }
    }

    private static final class Quiet implements NfcController.Listener {
        @Override public void read(VasReader.Read read) { }
        @Override public void tag(NdefReader.Tag tag) { }
        @Override public void error(String code) { }
    }

    private final FakeRadio radio = new FakeRadio();
    private final NfcController controller = new NfcController((Activity) null, new Quiet(), radio);

    @Test public void readerModeRunsOnlyWhileResumed() {
        controller.start(List.of("pass.a"), true, false);
        assertEquals("not resumed yet", 0, radio.enables);
        controller.resumed(true);
        assertEquals(1, radio.enables);
        controller.resumed(false);
        assertEquals(1, radio.disables);
        controller.resumed(true);
        assertEquals(2, radio.enables);
    }

    @Test public void anUnchangedStartDoesNotRestartReaderMode() {
        controller.resumed(true);
        controller.start(List.of("pass.a"), true, false);
        controller.start(List.of("pass.a"), true, false);
        assertEquals(1, radio.enables);
        controller.start(List.of("pass.a"), true, true);
        assertEquals(2, radio.enables);
    }

    @Test public void anOpenUsbWindowTurnsReaderModeOffAndTheCloseBringsItBack() {
        controller.resumed(true);
        controller.start(List.of("pass.a"), true, false);
        int[] changes = {0};
        controller.stateChanged = () -> changes[0]++;
        controller.externalWrite("usb", true);
        assertEquals(1, radio.disables);
        assertEquals(1, changes[0]);
        controller.externalWrite("usb", true);
        assertEquals("repeat is a no-op", 1, changes[0]);
        controller.externalWrite("usb", false);
        assertEquals(2, radio.enables);
        assertEquals(2, changes[0]);
    }

    @Test public void windowsFromTwoSourcesKeepItOffUntilBothClose() {
        controller.resumed(true);
        controller.start(List.of("pass.a"), true, false);
        controller.externalWrite("usb", true);
        controller.externalWrite("ble", true);
        controller.externalWrite("usb", false);
        assertEquals("ble still open", 1, radio.enables);
        controller.externalWrite("ble", false);
        assertEquals(2, radio.enables);
    }

    @Test public void pausingDuringAUsbWindowStaysOffAfterTheWindowCloses() {
        controller.resumed(true);
        controller.start(List.of("pass.a"), true, false);
        controller.externalWrite("usb", true);
        controller.resumed(false);
        controller.externalWrite("usb", false);
        assertEquals("paused: nothing re-enabled", 1, radio.enables);
        controller.resumed(true);
        assertEquals(2, radio.enables);
    }

    @Test public void holdRefusesWhileAWindowIsOpenOrPaused() {
        assertFalse("not resumed", controller.hold(tag -> { }));
        controller.resumed(true);
        controller.externalWrite("usb", true);
        assertFalse("window open", controller.hold(tag -> { }));
        controller.externalWrite("usb", false);
        assertTrue(controller.hold(tag -> { }));
    }

    @Test public void aHeldSessionGoesOffOnPauseAndBackOnResume() {
        controller.resumed(true);
        assertTrue(controller.hold(tag -> { }));
        int enables = radio.enables;
        controller.resumed(false);
        assertEquals(1, radio.disables);
        controller.resumed(true);
        assertEquals(enables + 1, radio.enables);
    }

    @Test public void nfcSwitchOffStopsReaderMode() {
        controller.resumed(true);
        controller.start(List.of("pass.a"), true, false);
        controller.nfcSwitch(ReaderModeState.Switch.OFF);
        assertEquals(1, radio.disables);
        controller.nfcSwitch(ReaderModeState.Switch.AUTO);
        assertEquals(2, radio.enables);
    }

    @Test public void unavailableAdapterNeverEnables() {
        radio.available = false;
        controller.resumed(true);
        controller.start(List.of("pass.a"), true, false);
        assertEquals(0, radio.enables);
    }

    @Test public void aHeldSessionIsNotRestartedByAnUnrelatedStateChange() {
        controller.resumed(true);
        assertTrue(controller.hold(tag -> { }));
        int enables = radio.enables;
        controller.nfcSwitch(ReaderModeState.Switch.AUTO);
        controller.resumed(true);
        assertEquals("no restart, no dropped tag", enables, radio.enables);
        assertEquals(0, radio.disables);
    }

    @Test public void aUsbWindowOpeningDuringAHeldSessionTurnsReaderModeOff() {
        controller.resumed(true);
        assertTrue(controller.hold(tag -> { }));
        controller.externalWrite("usb", true);
        assertEquals(1, radio.disables);
        int enables = radio.enables;
        controller.externalWrite("usb", false);
        assertEquals(enables + 1, radio.enables);
    }
}
