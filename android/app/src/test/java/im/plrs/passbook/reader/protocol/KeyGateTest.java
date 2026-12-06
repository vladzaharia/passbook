package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ApduAllowList.Options;
import org.junit.Test;

/** G-8: the keyless read frames, and the pre-hold 90 71 of a verified blank hold. */
public class KeyGateTest {
    private static final String PRE = "9071000002000000";

    private static boolean read(String apdu, KeyGate keys) {
        return ApduAllowList.isApduAllowed(apdu, Intent.READ, new Options(true, "unknown", null, TagLock.NONE, null, keys.versionPending()));
    }

    private static boolean program(String apdu, KeyGate keys) {
        return ApduAllowList.isApduAllowed(apdu, Intent.PROGRAM, new Options(true, "unknown", null, TagLock.NONE, null, false)) && keys.admit(apdu);
    }

    @Test public void keylessReadFrames() {
        KeyGate keys = new KeyGate();
        assertTrue(read("9060000000", keys));
        assertTrue(ApduAllowList.keylessReadOk("903c0000010000", false));
        assertTrue(ApduAllowList.keylessReadOk("903C0000010000", false));
        assertFalse("continuation needs a pending version", read("90AF000000", keys));
        keys.observeRead("9060000000", "0400010100160591AF");
        assertTrue(read("90AF000000", keys));
        keys.observeRead("90AF000000", "9100");
        assertFalse(read("90AF000000", keys));
    }

    @Test public void noAuthenticateUnderRead() {
        KeyGate keys = new KeyGate();
        assertFalse(read(PRE, keys));
        assertFalse(read("9071000002010000", keys));
        assertFalse(read("90AA000001000000", keys));
    }

    @Test public void blankHoldAllowsOnePreHold71() {
        KeyGate keys = new KeyGate();
        keys.purpose("blank");
        assertFalse("other keyNo", program("9071000002010000", keys));
        assertTrue(program(PRE.toLowerCase(), keys));
        assertFalse("second before the lift", program(PRE, keys));
    }

    @Test public void countSurvivesAReSentHold() {
        KeyGate keys = new KeyGate();
        keys.purpose("blank");
        assertTrue(program(PRE, keys));
        keys.purpose("blank");
        assertFalse(program(PRE, keys));
        keys.drop();
        keys.purpose("blank");
        assertFalse("a drop keeps the count", program(PRE, keys));
        keys.reset();
        keys.purpose("blank");
        assertTrue("a new session starts again", program(PRE, keys));
    }

    @Test public void rekeyAndPurposelessHoldsHaveNoCountOrKeyNoRule() {
        for (String purpose : new String[] {"rekey", null}) {
            KeyGate keys = new KeyGate();
            keys.purpose(purpose);
            for (int i = 0; i < 5; i++) assertTrue(program("9071000002010000", keys));
            assertTrue(program(PRE, keys));
        }
    }

    @Test public void refusedFrameClearsPending() {
        KeyGate keys = new KeyGate();
        keys.observeRead("9060000000", "0400010100160591AF");
        assertTrue(keys.versionPending());
        keys.clearPending();
        assertEquals(false, keys.versionPending());
    }
}
