package im.plrs.passbook.reader.protocol;

import im.plrs.passbook.reader.protocol.ApduAllowList.Gate;
import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ApduAllowList.Options;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

/**
 * The card sessions of one external reader: a card arrives, the page gets one session for it, its APDUs are checked
 * against the allow-list of the reader's current intent and relayed, and the session ends on {@code done}, on 10 s
 * without a page message, when the card leaves, or when the reader is detached. A card held still is one session; after
 * {@code done} the next one waits for removal. Pure: the transport is a {@link Slot}, events leave through {@link Out},
 * time is injected ({@link Clock} is monotonic and also times the arm's window).
 * <p>
 * Threads: {@link #poll}, {@link #apdus}, {@link #done}, {@link #expire} and {@link #cancel} run on the reader's one IO
 * thread and are the only callers of the slot. {@link #detach} may come from any thread: it ends the session and tells
 * the relay in flight, which stops after its current exchange. APDUs and responses are never logged.
 */
public final class ReaderCard {
    /** The card transport. {@link #present} is the slot status; {@link #powerOn} gives the ATR. */
    public interface Slot {
        byte[] powerOn() throws IOException;
        void powerOff() throws IOException;
        boolean present() throws IOException;
        byte[] transmit(byte[] apdu) throws IOException;
    }
    public interface Clock { long now(); }
    public interface Out {
        void card(String session, String atr);
        /** The card left, the reader went away, or the session timed out. Once per session. */
        void cardGone(String session);
        /** {@code code} is CARD_LOST or READER_DISCONNECTED, or null. */
        void apdu(String id, String session, List<String> responses, boolean refused, String code);
        /** Session open or closed: the reader's reported state may differ. */
        void changed();
        /** Call {@link #expire} at this time on the {@link Clock}; -1 cancels. */
        void deadline(long atMs);
    }

    /** The app ends a card session this long after the last page message. */
    public static final long SESSION_MS = 10_000;
    /** The Type 4 and Type 2 probes the shell sends itself, before a write. */
    private static final byte[] GET_VERSION = {(byte) 0xFF, 0, 0, 0, 1, 0x60};
    /** DESFire native {@code GetVersion}, sent once per card to tell the NXP DESFire family (the Secure tier) from other Type 4 tags. */
    private static final byte[] TYPE4_GET_VERSION = {(byte) 0x90, 0x60, 0, 0, 0};
    private static final byte[] READ_PAGE_3 = {(byte) 0xFF, (byte) 0xB0, 0, 3, 4};

    private final String reader;
    private final Slot slot;
    private final Out out;
    private final Clock clock;
    private final Supplier<String> ids;
    private final ReaderArms arms;
    private final boolean passThrough;

    private String session;
    private long generation;
    private long deadline;
    private boolean detached;
    private boolean waitingRemoval;
    private boolean failed;
    private String lastAtr;
    private String skipAtr;
    private long skipUntil;
    private boolean probed;
    private String chip = "unknown";
    private Integer ccSize;
    private boolean page3Blank;
    private Gate gate = Gate.fresh();
    private byte[] challenge;

    public ReaderCard(String reader, Slot slot, Out out, Clock clock, Supplier<String> ids, ReaderArms arms, boolean passThrough) {
        this.reader = reader; this.slot = slot; this.out = out; this.clock = clock; this.ids = ids;
        this.arms = arms; this.passThrough = passThrough;
    }

    public synchronized boolean open() { return session != null; }
    public synchronized String lastAtr() { return lastAtr; }

    /** After a reconnect: the same ATR seen again before {@code untilMs} is the card already read, not a new one. */
    public synchronized void skipRecent(String atr, long untilMs) { skipAtr = atr; skipUntil = untilMs; }

    /** A slot-status or slot-change observation. */
    public void poll(boolean present) {
        synchronized (this) {
            if (detached) return;
            if (!present) {
                String ended = session;
                if (ended != null) clearSession();
                waitingRemoval = false; failed = false;
                if (ended != null) { out.cardGone(ended); out.changed(); }
                return;
            }
            if (session != null || waitingRemoval || failed) return;
        }
        byte[] atr;
        try { atr = slot.powerOn(); }
        catch (CcidSlot.NoCardException gone) { return; }
        catch (IOException unreadable) { synchronized (this) { failed = true; } return; }
        boolean skip;
        synchronized (this) {
            if (detached) return;
            String hex = ApduAllowList.hex(atr);
            skip = skipAtr != null && skipAtr.equals(hex) && clock.now() < skipUntil;
            skipAtr = null;
            if (skip) { waitingRemoval = true; }
            else if (session == null) {
                session = ids.get(); lastAtr = hex; generation++;
                probed = false; chip = "unknown"; ccSize = null; page3Blank = false; gate = Gate.fresh();
                deadline = clock.now() + SESSION_MS;
                arms.seen(reader, clock.now());
                out.deadline(deadline);
                out.card(session, hex);
                out.changed();
            }
        }
        if (skip) powerOffQuietly();
    }

    /** Relays the APDUs in order; stops at the first one refused, failed, or answered outside 9000 and 9100. Exactly one reply. */
    public void apdus(String id, String forSession, List<String> apdus) {
        List<String> responses = new ArrayList<>();
        long mine;
        synchronized (this) {
            if (detached || session == null || !forSession.equals(session)) { out.apdu(id, forSession, responses, true, detached ? "READER_DISCONNECTED" : null); return; }
            mine = generation;
            deadline = clock.now() + SESSION_MS;
            out.deadline(deadline);
        }
        try {
            for (String apdu : apdus) {
                byte[] frame = null;
                boolean refusedEnd = false;
                boolean probe;
                synchronized (this) {
                    if (stale(mine)) { replyEnded(id, forSession, responses); return; }
                    Intent intent = arms.intent(reader, clock.now());
                    probe = intent == Intent.WRITE && !probed;
                }
                if (probe) probeTag(mine, apdu.startsWith("00"));
                synchronized (this) {
                    if (stale(mine)) { replyEnded(id, forSession, responses); return; }
                    Intent intent = arms.intent(reader, clock.now());
                    Options options = new Options(passThrough, chip, ccSize, TagLock.NONE, gate);
                    int[] values = ApduAllowList.toBytes(apdu);
                    if (values == null || !ApduAllowList.isApduAllowed(apdu, intent, options) || formatBlocked(values)) {
                        out.apdu(id, forSession, responses, true, null);
                        return;
                    }
                    if (zeroKeyReply(values)) { endRefused(id, forSession, responses); refusedEnd = true; }
                    else frame = bytes(values);
                }
                if (refusedEnd) { powerOffQuietly(); return; }
                String response = ApduAllowList.hex(slot.transmit(frame));
                synchronized (this) {
                    if (stale(mine)) { replyEnded(id, forSession, responses); return; }
                    responses.add(response);
                    challenge = challengeOf(apdu, response);
                    gate = ApduAllowList.observe(gate, apdu, response);
                    if (writesPage3(bytes(ApduAllowList.toBytes(apdu)))) page3Blank = false;
                }
                if (!response.endsWith("9000") && !response.endsWith("9100")) break;
            }
        } catch (IOException failure) {
            endFailed(id, forSession, responses, mine, failure instanceof CcidSlot.NoCardException ? "CARD_LOST" : "READER_DISCONNECTED");
            return;
        }
        synchronized (this) {
            if (stale(mine)) { replyEnded(id, forSession, responses); return; }
            out.apdu(id, forSession, responses, false, null);
        }
    }

    private boolean stale(long mine) { return detached || session == null || generation != mine; }

    /** The session ended while an exchange ran: say why, with what the relay got through. */
    private void replyEnded(String id, String forSession, List<String> responses) {
        if (detached) out.apdu(id, forSession, responses, false, "READER_DISCONNECTED");
        else out.apdu(id, forSession, List.of(), true, null);
    }

    private void endFailed(String id, String forSession, List<String> responses, long mine, String code) {
        synchronized (this) {
            if (stale(mine)) { replyEnded(id, forSession, responses); return; }
            String ended = session;
            clearSession();
            out.apdu(id, forSession, responses, false, code);
            out.cardGone(ended);
            out.changed();
        }
    }

    /** A first keying under the public zero key: AuthenticateEV2First part two answering the challenge the card just gave. */
    private boolean zeroKeyReply(int[] v) {
        if (challenge == null || (v.length != 37 && v.length != 38) || v[0] != 0x90 || v[1] != 0xAF || v[4] != 0x20) return false;
        byte[] part2 = new byte[32];
        for (int i = 0; i < 32; i++) part2[i] = (byte) v[5 + i];
        return Ev2ZeroKey.matches(challenge, part2);
    }

    /** Remembers E(RndB) when an AES authentication (EV2First or the native AES one) answered 91AF; any other exchange forgets it. */
    private static byte[] challengeOf(String apdu, String response) {
        int[] v = ApduAllowList.toBytes(apdu);
        if (v == null || v.length < 2 || v[0] != 0x90 || (v[1] != 0x71 && v[1] != 0xAA) || response.length() != 36 || !response.endsWith("91AF")) return null;
        return bytes(ApduAllowList.toBytes(response.substring(0, 32)));
    }

    /** The reply was refused: end the session, the page has had its one answer. */
    private void endRefused(String id, String forSession, List<String> responses) {
        String ended = session;
        clearSession();
        waitingRemoval = true;
        out.apdu(id, forSession, responses, true, null);
        out.cardGone(ended);
        out.changed();
    }

    /** The shell names the Type 2 chip itself from GET_VERSION, and reads page 3 for the CC size and the one-time format guard. */
    private void probeTag(long mine, boolean iso7816) throws IOException {
        String chipName = "unknown";
        if (passThrough) {
            String answer = ApduAllowList.hex(slot.transmit(GET_VERSION));
            if (answer.length() == 20 && answer.endsWith("9000")) chipName = ApduAllowList.chipFromVersion(answer.substring(0, 16));
        }
        Integer size = null;
        boolean blank = false;
        // Fail closed: a probe that fails or times out leaves the gate secure; only a lost card ends the probe.
        // Only an ISO 7816 (Type 4) write needs the DESFire probe; a Type 2 tag never sees it.
        String version = null;
        if (iso7816) {
            try { version = ApduAllowList.hex(slot.transmit(TYPE4_GET_VERSION)); }
            catch (CcidSlot.NoCardException gone) { throw gone; }
            catch (IOException | RuntimeException unanswered) { version = ""; }
        }
        String page = ApduAllowList.hex(slot.transmit(READ_PAGE_3));
        if (page.length() == 12 && page.endsWith("9000")) {
            if (page.startsWith("E1")) size = Integer.parseInt(page.substring(4, 6), 16);
            blank = page.startsWith("00000000");
        }
        synchronized (this) {
            if (stale(mine)) return;
            chip = chipName; ccSize = size; page3Blank = blank; probed = true;
            if (version != null) gate = ApduAllowList.probe(gate, version);
        }
    }

    /** Page 3 is one-time programmable: the format CC may be written only while the page read back all zero. */
    private boolean formatBlocked(int[] b) { return writesPage3(bytes(b)) && !page3Blank; }

    private static boolean writesPage3(byte[] b) {
        if (b == null) return false;
        if (b.length == 9 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD6) return b[3] == 3;
        return b.length == 11 && (b[0] & 0xFF) == 0xFF && b[1] == 0 && (b[5] & 0xFF) == 0xA2 && b[6] == 3;
    }

    /** The page ended the session ({@code readerCardDone}): power the card off; the next session waits for removal. */
    public void done(String forSession) {
        synchronized (this) {
            if (session == null || !forSession.equals(session)) return;
            clearSession();
            waitingRemoval = true;
            out.changed();
        }
        powerOffQuietly();
    }

    /** The page is gone (navigation, hello, pause): end quietly, no event. */
    public void cancel() {
        synchronized (this) {
            if (session == null) return;
            clearSession();
            waitingRemoval = true;
        }
        powerOffQuietly();
    }

    /** The timer fired: ends the session and tells the page once the idle time has passed, else sets the timer again. */
    public void expire() {
        synchronized (this) {
            if (session == null) return;
            if (clock.now() < deadline) { out.deadline(deadline); return; }
            String ended = session;
            clearSession();
            waitingRemoval = true;
            out.cardGone(ended); out.changed();
        }
        powerOffQuietly();
    }

    /** The reader was unplugged or closed: any thread. The card goes with it. */
    public synchronized void detach() {
        if (detached) return;
        detached = true;
        String ended = session;
        clearSession();
        if (ended != null) { out.cardGone(ended); out.changed(); }
    }

    private void clearSession() {
        session = null; challenge = null; generation++; gate = Gate.fresh(); probed = false;
        arms.released(reader);
        out.deadline(-1);
    }

    private void powerOffQuietly() {
        try { slot.powerOff(); }
        catch (IOException ignored) { /* the card is being dropped; a dead link shows up as the next poll or detach */ }
    }

    private static byte[] bytes(int[] values) {
        if (values == null) return null;
        byte[] out = new byte[values.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) values[i];
        return out;
    }
}
