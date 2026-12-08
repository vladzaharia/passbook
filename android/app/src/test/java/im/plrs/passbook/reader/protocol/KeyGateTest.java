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

    private static int[] frame(byte[] part2) {
        int[] f = new int[37];
        int[] h = {0x90, 0xAF, 0x00, 0x00, 0x20};
        System.arraycopy(h, 0, f, 0, 5);
        for (int i = 0; i < 32; i++) f[5 + i] = part2[i] & 0xFF;
        return f;
    }

    private static String sha(byte[] data) throws Exception {
        StringBuilder b = new StringBuilder();
        for (byte x : java.security.MessageDigest.getInstance("SHA-256").digest(data)) b.append(String.format("%02x", x & 0xFF));
        return b.toString();
    }

    private static KeyGate lifted(byte[] challenge, byte[] part2, long deadline) throws Exception {
        KeyGate keys = new KeyGate();
        keys.purpose("blank");
        StringBuilder c = new StringBuilder();
        for (byte x : challenge) c.append(String.format("%02x", x & 0xFF));
        keys.lift("h1", "04aabb", new TagHold.Bind(c.toString(), sha(part2)), deadline);
        return keys;
    }

    @Test public void deadlineIsMonotonicAndExclusive() throws Exception {
        byte[] ch = new byte[16], p2 = new byte[32];
        java.util.Arrays.fill(ch, (byte) 7); java.util.Arrays.fill(p2, (byte) 9);
        assertFalse("at the deadline", lifted(ch, p2, 1000).spend(ch, frame(p2), "04AABB", "usb", 1000));
        assertFalse("after the deadline", lifted(ch, p2, 1000).spend(ch, frame(p2), "04AABB", "usb", 1001));
        KeyGate keys = lifted(ch, p2, 1000);
        assertTrue("before the deadline", keys.spend(ch, frame(p2), "04AABB", "builtin", 999));
        assertFalse("spent", keys.spend(ch, frame(p2), "04AABB", "builtin", 999));
        assertFalse("bluetooth", lifted(ch, p2, 1000).spend(ch, frame(p2), "04AABB", "bluetooth", 0));
    }

    @Test public void hashCoversOnlyTheThirtyTwoPart2Bytes() throws Exception {
        byte[] ch = new byte[16], p2 = new byte[32];
        java.util.Arrays.fill(p2, (byte) 5);
        int[] f = frame(p2);
        byte[] all = new byte[37];
        for (int i = 0; i < 37; i++) all[i] = (byte) f[i];
        KeyGate wholeApdu = new KeyGate();
        wholeApdu.purpose("blank");
        wholeApdu.lift("h1", "04aabb", new TagHold.Bind("00".repeat(16), sha(all)), 1000);
        assertFalse("hash over the whole APDU", wholeApdu.spend(ch, f, "04aabb", "usb", 0));
        assertTrue("hash over frame[5..37)", lifted(ch, p2, 1000).spend(ch, f, "04aabb", "usb", 0));
        int[] f38 = java.util.Arrays.copyOf(f, 38);
        assertTrue("38-byte frame, same range", lifted(ch, p2, 1000).spend(ch, f38, "04aabb", "usb", 0));
    }

    private static final String[] WRITES = {"908D00000DABABABABABABABABABABABABAB00", "905F000007ABABABABABABAB00", "90C4000011ABABABABABABABABABABABABABABABABAB00"};

    private static KeyGate blank(TagHold.Bind bind) {
        KeyGate keys = new KeyGate();
        keys.purpose("blank");
        keys.lift("h1", "04aabb", bind, 1000);
        return keys;
    }

    @Test public void blankHoldWithoutBindRefusesWritesAndKeyChanges() {
        KeyGate keys = blank(null);
        for (String apdu : WRITES) assertFalse(apdu, program(apdu, keys));
    }

    @Test public void blankHoldWithoutBindAllowsPart1AndKeylessReads() {
        KeyGate keys = blank(null);
        assertTrue(program(PRE, keys));
        for (String apdu : new String[] {"9060000000", "90640000010100", "90F50000010200", "903C0000010000", "90AF000000"}) assertTrue(apdu, program(apdu, keys));
    }

    @Test public void blankHoldWithBindAllowsWritesAsBefore() {
        KeyGate keys = blank(new TagHold.Bind("00".repeat(16), "11".repeat(32)));
        for (String apdu : WRITES) assertTrue(apdu, program(apdu, keys));
    }

    @Test public void bindArrivingOnRefetchOpensWrites() {
        KeyGate keys = blank(null);
        assertFalse(program(WRITES[0], keys));
        keys.lift("h1", "04aabb", new TagHold.Bind("00".repeat(16), "11".repeat(32)), 1000);
        assertTrue(program(WRITES[0], keys));
    }

    @Test public void purposelessProgramHoldIsUnchanged() {
        KeyGate keys = new KeyGate();
        for (String apdu : WRITES) assertTrue(apdu, program(apdu, keys));
    }

    @Test public void isoWritesStayWriteOnly() {
        Options o = new Options(true, "unknown", null, TagLock.NONE, null, false);
        assertFalse(ApduAllowList.isApduAllowed("00D600000400000000", Intent.PROGRAM, o));
        assertFalse(ApduAllowList.isApduAllowed("FFD600040400000000", Intent.PROGRAM, o));
    }

    private static KeyGate boundGate() { return blank(new TagHold.Bind("00".repeat(16), "11".repeat(32))); }

    private static boolean writesOpen(KeyGate keys) { return program(WRITES[0], keys); }

    @Test public void boundIsSetByLiftWithBind() {
        assertTrue(writesOpen(boundGate()));
    }

    @Test public void boundIsClearedByPurpose() {
        KeyGate keys = boundGate();
        keys.purpose("rekey");
        keys.purpose("blank");
        assertFalse(writesOpen(keys));
    }

    @Test public void boundIsClearedByDrop() {
        KeyGate keys = boundGate();
        keys.drop();
        keys.purpose("blank");
        assertFalse(writesOpen(keys));
    }

    @Test public void boundIsClearedByReset() {
        KeyGate keys = boundGate();
        keys.reset();
        keys.purpose("blank");
        assertFalse(writesOpen(keys));
    }

    @Test public void unboundBlankRefusesEveryOtherNativeIns() {
        KeyGate keys = blank(null);
        for (String apdu : new String[] {"90510000", "90500000", "90AA000000", "90C400000100"}) assertFalse(apdu, program(apdu, keys));
    }
}
