package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ReaderModeStateTest {
    @Test public void matrix() {
        for (boolean resumed : new boolean[] {false, true})
            for (boolean write : new boolean[] {false, true})
                for (boolean available : new boolean[] {false, true})
                    for (ReaderModeState.Switch mode : ReaderModeState.Switch.values()) {
                        ReaderModeState state = new ReaderModeState();
                        state.resumed(resumed); state.externalWrite(write); state.nfcSwitch(mode);
                        boolean expected = resumed && !write && available && mode != ReaderModeState.Switch.OFF;
                        assertEquals(resumed + "/" + write + "/" + available + "/" + mode, expected, state.readerModeOn(available));
                    }
    }

    @Test public void unknownBehavesLikeAuto() {
        ReaderModeState state = new ReaderModeState();
        state.resumed(true);
        assertEquals(ReaderModeState.Switch.UNKNOWN, state.nfcSwitch());
        assertTrue(state.readerModeOn(true));
        state.nfcSwitch(null);
        assertTrue(state.readerModeOn(true));
    }

    @Test public void writeSettlesBackOn() {
        ReaderModeState state = new ReaderModeState();
        state.resumed(true); state.nfcSwitch(ReaderModeState.Switch.AUTO);
        state.externalWrite(true);
        assertFalse(state.readerModeOn(true));
        state.externalWrite(false);
        assertTrue(state.readerModeOn(true));
    }

    @Test public void offStaysOffAfterWrite() {
        ReaderModeState state = new ReaderModeState();
        state.resumed(true); state.nfcSwitch(ReaderModeState.Switch.OFF);
        state.externalWrite(true); state.externalWrite(false);
        assertFalse(state.readerModeOn(true));
    }
}
