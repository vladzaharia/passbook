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
        /** The armed hold verified for the card of {@code session}: {@code lock} is the level it allows. */
        default void hold(String session, String intent, String lock, long expiresAt) {}
        /** The armed hold was refused; the arm is dropped and the reader is back to {@code read}. */
        default void holdFailed(String session, String code) {}
        /** A step arrived after the verified window closed: refused {@code HOLD_EXPIRED}. */
        default void apduExpired(String id, String session, List<String> responses) { apdu(id, session, responses, true, null); }
    }

    /** The hold check (A11): blocking, so only the reader's IO thread calls it. Null answers nothing, which fails closed. */
    public interface Holds {
        TagHold.Verdict verify(String holdId, String intent, String uid);
        default long wall() { return System.currentTimeMillis(); }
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
    private Holds holds;
    private final KeyGate keys = new KeyGate();
    /** An armed hold verified for this card session. */
    private boolean upgraded;
    /** The first hold id the page named for this card session, verified or not: it fixes the session. */
    private String holdId;
    /** The verdict in force and the UID the shell read itself when it was fetched (the lift is bound to both). */
    private TagHold.Verdict held;
    private Intent heldIntent;
    private String uid;
    /** {@code usb} for this reader; a zero-key lift is allowed on {@code builtin} and {@code usb} only. */
    private String transport = "usb";
    private static final byte[] GET_UID = {(byte) 0xFF, (byte) 0xCA, 0, 0, 0};

    public ReaderCard(String reader, Slot slot, Out out, Clock clock, Supplier<String> ids, ReaderArms arms, boolean passThrough) {
        this.reader = reader; this.slot = slot; this.out = out; this.clock = clock; this.ids = ids;
        this.arms = arms; this.passThrough = passThrough;
    }

    /** The hold check; unset, every armed hold is refused. */
    public synchronized void holds(Holds checker) { holds = checker; }

    /** The reader's transport for the lift rule: {@code usb} (default), {@code bluetooth} or {@code ble} never lift. */
    public synchronized void transport(String name) { transport = name; }

    /** An armed hold verified for the live card session. */
    public synchronized boolean upgraded() { return session != null && upgraded; }

    public synchronized boolean live(String forSession) { return session != null && session.equals(forSession); }

    public synchronized boolean open() { return session != null; }
    public synchronized String lastAtr() { return lastAtr; }

    /** After a reconnect: the same ATR seen again before {@code untilMs} is the card already read, not a new one. */
    public synchronized void skipRecent(String atr, long untilMs) { skipAtr = atr; skipUntil = untilMs; }

    /** A slot-change notice: with a card present and a session open it is a swap, so the session ends and the new card is read. */
    public void slotChange(boolean present) {
        if (present) synchronized (this) { waitingRemoval = false; }
        if (present && open()) poll(false);
        poll(present);
    }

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
        String fresh = null;
        synchronized (this) {
            if (detached) return;
            String hex = ApduAllowList.hex(atr);
            skip = skipAtr != null && skipAtr.equals(hex) && clock.now() < skipUntil;
            skipAtr = null;
            if (skip) { waitingRemoval = true; }
            else if (session == null) {
                session = ids.get(); lastAtr = hex; generation++;
                probed = false; chip = "unknown"; ccSize = null; page3Blank = false; gate = Gate.fresh(); keys.reset(); upgraded = false; holdId = null; held = null; heldIntent = null; uid = null;
                deadline = clock.now() + SESSION_MS;
                arms.seen(reader, clock.now());
                out.deadline(deadline);
                out.card(session, hex);
                out.changed();
                fresh = session;
            }
        }
        if (skip) powerOffQuietly();
        if (fresh != null) checkHold(fresh);
    }

    /** As {@link #checkHold(String, boolean)} for a card that just arrived: a refusal leaves the session {@code read}. */
    public void checkHold(String forSession) { checkHold(forSession, false); }

    /**
     * An armed {@code write} or {@code program} hold meets a card: reads the card's UID with the reader's own {@code FF CA} (never the page),
     * fetches and verifies the hold for it, and answers {@code hold} or {@code holdFailed}. A failure drops the arm. Runs on the IO thread.
     * {@code SESSION_NOT_READ}: {@code forSession} is not this card's live session, or an armed hold already verified for it.
     * The first hold id named fixes the session: another one is {@code HOLD_UNVERIFIED}. {@code frame} is a hold the page asked for on a live
     * session ({@code readerArm} with a session): a refusal answers {@code holdFailed} with the code and ends the card session, as a tag session does.
     */
    public void checkHold(String forSession, boolean frame) {
        ReaderArms.Pending pending;
        long mine;
        Holds checker;
        String early = null;
        synchronized (this) {
            pending = arms.pending(reader, clock.now());
            if (pending == null && !upgraded) return;
            if (detached || session == null || !session.equals(forSession) || upgraded || pending == null) {
                arms.drop(reader);
                out.holdFailed(forSession, "SESSION_NOT_READ");
                return;
            }
            if (holdId != null && !holdId.equals(pending.hold())) early = TagHold.UNVERIFIED;
            else if (holdId == null) holdId = pending.hold();
            mine = generation; checker = holds;
        }
        if (early != null) { arms.drop(reader); refuseHold(early); return; }
        String nat = readUid();
        TagHold.Verdict verdict = checker == null || nat == null ? null : checker.verify(pending.hold(), pending.intent().name().toLowerCase(java.util.Locale.ROOT), nat);
        // The fetch can take seconds: the same card must still answer with the same UID, else the verdict was for another one.
        if (verdict != null && verdict.ok() && !nat.equals(readUid())) verdict = null;
        long wall = checker == null ? 0 : checker.wall();
        String refused;
        synchronized (this) {
            if (stale(mine)) return;
            if (verdict == null || !verdict.ok() || !arms.verified(reader, pending.hold(), verdict, wall, clock.now())) {
                refused = verdict == null || verdict.ok() ? TagHold.UNVERIFIED : verdict.code();
                arms.drop(reader);
                if (!frame) { out.holdFailed(session, refused); return; }
            } else {
                upgraded = true; held = verdict; heldIntent = pending.intent(); uid = nat;
                keys.purpose(arms.purpose(reader, clock.now()));
                keys.lift(holdId, uid, verdict.bind(), clock.now() + Math.max(0, verdict.expiresAt() - wall));
                out.hold(session, pending.intent().name().toLowerCase(java.util.Locale.ROOT), arms.lock(reader, clock.now()).name().toLowerCase(java.util.Locale.ROOT), verdict.expiresAt());
                return;
            }
        }
        refuseHold(refused);
    }

    /**
     * The page fetched the hold again on a card session whose armed hold already verified. Same id and intent, the purpose unchanged, a bind added but never
     * changed or dropped; the {@code 90 71} count and the spent flag carry over. A window already closed is {@code HOLD_EXPIRED}. Any refusal answers
     * {@code holdFailed} with the code and ends the card session. Runs on the IO thread.
     */
    public void refetchHold(String forSession, String hold, String intentName) {
        long mine;
        Holds checker;
        String known;
        String early = null;
        synchronized (this) {
            if (detached || session == null || !session.equals(forSession) || !upgraded || held == null) { out.holdFailed(forSession, "SESSION_NOT_READ"); return; }
            Intent armed = arms.intent(reader, clock.now());
            if (armed == Intent.READ) early = TagHold.EXPIRED;
            else if (hold == null || !hold.equals(holdId) || !armed.name().toLowerCase(java.util.Locale.ROOT).equals(intentName)) early = TagHold.UNVERIFIED;
            mine = generation; checker = holds; known = uid;
        }
        if (early != null) { refuseHold(early); return; }
        String nat = readUid();
        TagHold.Verdict verdict = checker == null || nat == null ? null : checker.verify(hold, intentName, nat);
        if (verdict != null && verdict.ok() && !nat.equals(readUid())) verdict = null;
        long wall = checker == null ? 0 : checker.wall();
        String refused = null;
        synchronized (this) {
            if (stale(mine)) return;
            if (verdict == null || !verdict.ok() || !nat.equalsIgnoreCase(known)) refused = verdict == null || verdict.ok() ? TagHold.UNVERIFIED : verdict.code();
            else if (!(java.util.Objects.equals(held.purpose(), verdict.purpose()) && KeyGate.bindKept(held.bind(), verdict.bind()))) refused = TagHold.UNVERIFIED;
            else if (!arms.verified(reader, hold, verdict, wall, clock.now())) refused = arms.intent(reader, clock.now()) == Intent.READ ? TagHold.EXPIRED : TagHold.UNVERIFIED;
            if (refused == null) {
                held = verdict;
                keys.purpose(arms.purpose(reader, clock.now()));
                keys.lift(holdId, uid, verdict.bind(), clock.now() + Math.max(0, verdict.expiresAt() - wall));
                out.hold(session, intentName, arms.lock(reader, clock.now()).name().toLowerCase(java.util.Locale.ROOT), verdict.expiresAt());
                return;
            }
        }
        refuseHold(refused);
    }

    /** The page's hold frame never reached a fetch (no usable hold id): answers {@code code} and ends the card session, as any refused hold frame does. */
    public void failHold(String forSession, String code) {
        boolean live;
        synchronized (this) { live = !detached && session != null && session.equals(forSession); }
        if (live) refuseHold(code); else out.holdFailed(forSession, "SESSION_NOT_READ");
    }

    /** A refused hold frame: {@code holdFailed} with the code, then the card session ends (the card is powered off, the next one waits for removal). */
    private void refuseHold(String code) {
        synchronized (this) {
            if (session == null) return;
            String ended = session;
            out.holdFailed(ended, code);
            clearSession();
            waitingRemoval = true;
            out.cardGone(ended);
            out.changed();
        }
        powerOffQuietly();
    }

    /** The card's UID from the reader's own {@code FF CA 00 00 00}: 4, 7, 8 or 10 bytes and 9000, else null (the hold is then unverified). */
    private String readUid() {
        try {
            byte[] answer = slot.transmit(GET_UID);
            if (answer == null || answer.length < 6) return null;
            int n = answer.length - 2;
            if ((answer[n] & 0xFF) != 0x90 || answer[n + 1] != 0 || !(n == 4 || n == 7 || n == 8 || n == 10)) return null;
            return ApduAllowList.hex(java.util.Arrays.copyOf(answer, n));
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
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
                    if (upgraded && intent == Intent.READ) {
                        // The verified window closed: no frame under it, and the page is told why. A read or program session ends; a write one goes back to read.
                        if (heldIntent == Intent.WRITE) {
                            upgraded = false; keys.drop();
                            out.apduExpired(id, forSession, responses);
                            return;
                        }
                        endExpired(id, forSession, responses);
                        refusedEnd = true;
                    } else {
                        Options options = new Options(passThrough, chip, ccSize, arms.lock(reader, clock.now()), gate, keys.versionPending());
                        int[] values = ApduAllowList.toBytes(apdu);
                        if (values == null || !ApduAllowList.isApduAllowed(apdu, intent, options) || formatBlocked(values)
                            || (intent == Intent.PROGRAM && !keys.admit(apdu))) {
                            keys.clearPending();
                            // A read or program session ends on any refusal; only a write session keeps refusing steps.
                            if (intent == Intent.WRITE) { out.apdu(id, forSession, responses, true, null); return; }
                            endRefused(id, forSession, responses);
                            refusedEnd = true;
                        } else if (Ev2ZeroKey.isZeroKeyReply(challenge, values) && !(intent == Intent.PROGRAM && keys.spend(challenge, values, uid, transport, clock.now()))) {
                            endRefused(id, forSession, responses);
                            refusedEnd = true;
                        } else frame = bytes(values);
                    }
                }
                if (refusedEnd) { powerOffQuietly(); return; }
                String response = ApduAllowList.hex(slot.transmit(frame));
                synchronized (this) {
                    if (stale(mine)) { replyEnded(id, forSession, responses); return; }
                    responses.add(response);
                    byte[] c = Ev2ZeroKey.challengeOf(apdu, response);
                    if (c != null) challenge = c;
                    gate = ApduAllowList.observe(gate, apdu, response);
                    if (arms.intent(reader, clock.now()) == Intent.READ) keys.observeRead(apdu, response);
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

    /** The reply was refused: end the session, the page has had its one answer. */
    private void endRefused(String id, String forSession, List<String> responses) {
        String ended = session;
        clearSession();
        waitingRemoval = true;
        out.apdu(id, forSession, responses, true, null);
        out.cardGone(ended);
        out.changed();
    }

    /** A step arrived after the verified window: the page is told {@code HOLD_EXPIRED}, then the session ends. */
    private void endExpired(String id, String forSession, List<String> responses) {
        String ended = session;
        clearSession();
        waitingRemoval = true;
        out.apduExpired(id, forSession, responses);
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
        session = null; challenge = null; generation++; gate = Gate.fresh(); probed = false; keys.reset(); upgraded = false; holdId = null; held = null; heldIntent = null; uid = null;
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
