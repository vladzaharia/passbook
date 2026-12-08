package im.plrs.passbook.reader.protocol;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;

/**
 * The per-session state behind the G-8 frames ({@code blank-keying.md} section 0), shared by {@link TagSession} and {@link ReaderCard}:
 * {@code versionPending} (the last answer to {@code 90 60} or {@code 90 AF} ended {@code 91AF}, so a {@code read} session may continue it)
 * and the {@code 90 71} count of a verified {@code blank} program hold. The count belongs to the session: a re-sent hold or a re-fetch never
 * resets it. A blank hold allows one {@code 90 71 00 00 02 00 00 00} before the zero-key lift is spent and four in all after it.
 * A {@code rekey} or purposeless program hold has no count and no keyNo rule.
 * <p>
 * The zero-key lift (A11b, {@code blank-keying.md} section 5) is {@code (holdId, challenge, part2Sha256, uid, deadline, spent)}: it exists only for a
 * verified blank hold with a bind that the shell fetched itself, belongs to this session, is spent by the one part 2 it lets through, and dies with
 * the session. {@code spent} survives a re-fetch ({@link #drop}); only {@link #reset} clears it. The deadline is on the monotonic clock.
 */
public final class KeyGate {
    private static final String PRE_HOLD = "9071000002000000";
    /** The native instructions a blank hold admits until it carries a bind (same set as iOS blankUnboundNativeIns). */
    private static final int[] BLANK_UNBOUND_NATIVE_INS = {0x71, 0xAF, 0x60, 0x64, 0xF5, 0x3C};
    private static final int BEFORE_LIFT = 1;
    private static final int AFTER_LIFT = 4;

    private boolean versionPending;
    private int n71;
    private boolean blank;
    private boolean lifted;
    private boolean bound;
    private boolean spent;
    private String liftHold;
    private String liftUid;
    private TagHold.Bind liftBind;
    private long liftDeadline;

    public synchronized boolean versionPending() { return versionPending; }

    /** The purpose of the verified program hold now in force, or null. The count is kept. */
    public synchronized void purpose(String purpose) { blank = "blank".equals(purpose); if (!blank) { lifted = false; bound = false; } }

    /**
     * Sets the lift from a verdict the shell fetched itself: only a {@code blank} purpose with a bind makes one, any other clears it. {@code uid} is the
     * natively read UID the hold was verified for; {@code deadlineMs} is on the monotonic clock ({@code now + min(expiresAt - wall now, 5 min)}). The spent flag is kept.
     */
    public synchronized void lift(String holdId, String uid, TagHold.Bind bind, long deadlineMs) {
        bound = blank && bind != null;
        lifted = blank && bind != null && holdId != null && uid != null;
        liftHold = lifted ? holdId : null; liftUid = lifted ? uid : null; liftBind = lifted ? bind : null; liftDeadline = deadlineMs;
    }

    public synchronized boolean lifted() { return lifted; }
    public synchronized boolean spent() { return spent; }

    /** The transports a key frame may use: built-in NFC and USB. Bluetooth and BLE never lift (rule 7). */
    public static boolean transportAllows(String transport) { return "builtin".equals(transport) || "usb".equals(transport); }

    /** A re-fetch may add a bind but never change or drop the one held; compared case-insensitively. */
    public static boolean bindKept(TagHold.Bind held, TagHold.Bind next) {
        if (held == null) return true;
        return next != null && held.challenge().equalsIgnoreCase(next.challenge())
            && (held.part2Sha256() == null ? next.part2Sha256() == null : held.part2Sha256().equalsIgnoreCase(next.part2Sha256()));
    }

    /**
     * The nine conditions for the one zero-key part 2 a blank hold lets through, checked at the frame the card is about to get. {@code challenge} is the
     * stored E(RndB); {@code frame} the whole APDU. True spends the lift: the frame is sent once, never again in this session.
     */
    public synchronized boolean spend(byte[] challenge, int[] frame, String nativeUid, String transport, long nowMs) {
        if (!lifted || spent || !transportAllows(transport) || nowMs >= liftDeadline) return false;
        if (nativeUid == null || !nativeUid.equalsIgnoreCase(liftUid)) return false;
        if (challenge == null || challenge == Ev2ZeroKey.UNJUDGED || challenge.length != 16) return false;
        if (frame == null || (frame.length != 37 && frame.length != 38)) return false;
        int[] header = {0x90, 0xAF, 0x00, 0x00, 0x20};
        for (int i = 0; i < header.length; i++) if (frame[i] != header[i]) return false;
        byte[] part2 = new byte[32];
        for (int i = 0; i < 32; i++) part2[i] = (byte) frame[5 + i];
        if (!hex(challenge).equalsIgnoreCase(liftBind.challenge()) || !hex(sha256(part2)).equalsIgnoreCase(liftBind.part2Sha256())) return false;
        spent = true;
        return true;
    }

    private static byte[] sha256(byte[] data) {
        try { return MessageDigest.getInstance("SHA-256").digest(data); }
        catch (NoSuchAlgorithmException unavailable) { throw new IllegalStateException(unavailable); }
    }

    private static String hex(byte[] data) {
        StringBuilder out = new StringBuilder(data.length * 2);
        for (byte b : data) out.append(String.format(Locale.ROOT, "%02x", b & 0xFF));
        return out.toString();
    }

    /** The hold left force (refused, expired, session ended): the purpose goes, the count stays. */
    public synchronized void drop() { blank = false; versionPending = false; lifted = false; bound = false; }

    /** Back to a new session. */
    public synchronized void reset() { versionPending = false; n71 = 0; blank = false; lifted = false; bound = false; spent = false; liftHold = null; liftUid = null; liftBind = null; }

    /**
     * A frame the allow-list already passed under {@code program}: false when the blank-hold {@code 90 71} rule stops it, or when a blank hold with no bind yet
     * gets any native instruction outside {@code BLANK_UNBOUND_NATIVE_INS}. Counts the frame.
     */
    public synchronized boolean admit(String apdu) {
        int[] b = ApduAllowList.toBytes(apdu);
        if (!blank || b == null || b.length < 2 || b[0] != 0x90) return true;
        if (!bound && !unboundIns(b[1])) return false;
        if (b[1] != 0x71) return true;
        if (!apdu.toUpperCase(Locale.ROOT).equals(PRE_HOLD) || n71 >= (spent ? AFTER_LIFT : BEFORE_LIFT)) return false;
        n71++;
        return true;
    }

    private static boolean unboundIns(int ins) {
        for (int allowed : BLANK_UNBOUND_NATIVE_INS) if (allowed == ins) return true;
        return false;
    }

    /** After an exchange under {@code read}: keeps {@code versionPending} true only for a {@code 91AF} answer to {@code 90 60} or {@code 90 AF}. */
    public synchronized void observeRead(String apdu, String resp) {
        String up = apdu.toUpperCase(Locale.ROOT);
        versionPending = resp != null && resp.toUpperCase(Locale.ROOT).endsWith("91AF") && (up.equals("9060000000") || up.equals("90AF000000"));
    }

    /** A refused or unrelated frame clears the pending continuation. */
    public synchronized void clearPending() { versionPending = false; }
}
