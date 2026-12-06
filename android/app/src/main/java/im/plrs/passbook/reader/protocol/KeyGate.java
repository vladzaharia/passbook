package im.plrs.passbook.reader.protocol;

import java.util.Locale;

/**
 * The per-session state behind the G-8 frames ({@code blank-keying.md} section 0), shared by {@link TagSession} and {@link ReaderCard}:
 * {@code versionPending} (the last answer to {@code 90 60} or {@code 90 AF} ended {@code 91AF}, so a {@code read} session may continue it)
 * and the {@code 90 71} count of a verified {@code blank} program hold. The count belongs to the session: a re-sent hold or a re-fetch never
 * resets it. With no zero-key lift (A11b) a blank hold allows exactly one {@code 90 71 00 00 02 00 00 00}; the lift is never spent here.
 * A {@code rekey} or purposeless program hold has no count and no keyNo rule.
 */
public final class KeyGate {
    private static final String PRE_HOLD = "9071000002000000";
    private static final int BEFORE_LIFT = 1;

    private boolean versionPending;
    private int n71;
    private boolean blank;

    public synchronized boolean versionPending() { return versionPending; }

    /** The purpose of the verified program hold now in force, or null. The count is kept. */
    public synchronized void purpose(String purpose) { blank = "blank".equals(purpose); }

    /** The hold left force (refused, expired, session ended): the purpose goes, the count stays. */
    public synchronized void drop() { blank = false; versionPending = false; }

    /** Back to a new session. */
    public synchronized void reset() { versionPending = false; n71 = 0; blank = false; }

    /** A frame the allow-list already passed under {@code program}: false when the blank-hold {@code 90 71} rule stops it. Counts the frame. */
    public synchronized boolean admit(String apdu) {
        int[] b = ApduAllowList.toBytes(apdu);
        if (!blank || b == null || b.length < 2 || b[0] != 0x90 || b[1] != 0x71) return true;
        if (!apdu.toUpperCase(Locale.ROOT).equals(PRE_HOLD) || n71 >= BEFORE_LIFT) return false;
        n71++;
        return true;
    }

    /** After an exchange under {@code read}: keeps {@code versionPending} true only for a {@code 91AF} answer to {@code 90 60} or {@code 90 AF}. */
    public synchronized void observeRead(String apdu, String resp) {
        String up = apdu.toUpperCase(Locale.ROOT);
        versionPending = resp != null && resp.toUpperCase(Locale.ROOT).endsWith("91AF") && (up.equals("9060000000") || up.equals("90AF000000"));
    }

    /** A refused or unrelated frame clears the pending continuation. */
    public synchronized void clearPending() { versionPending = false; }
}
