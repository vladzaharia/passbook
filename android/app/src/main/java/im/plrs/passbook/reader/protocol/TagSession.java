package im.plrs.passbook.reader.protocol;

import im.plrs.passbook.reader.protocol.ApduAllowList.Gate;
import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ApduAllowList.Options;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

/**
 * One tag session: arm, hold the first tag, relay allow-listed APDUs, end. Pure: the NFC stack sits behind
 * {@link Link} and {@link Out}, and time behind {@link Clock}, so the JVM tests drive it with fakes. Until a tag is held the
 * session is known by the {@code tagSession} op id; once held, by a minted id. The native layer bounds the window itself: {@code write} and {@code program} need a
 * hold and an {@code expiresAt} inside {@link ApduAllowList#programArmWindowOk}, and nothing is relayed after it.
 * The page's hold is not checked here (the server does that). APDUs and their responses are never logged.
 * <p>
 * Threads: state changes are synchronized and {@link #apdus} may run on an IO thread. The tag exchange runs outside
 * the lock, so {@link #cancel}, {@link #end} and {@link #expire} never wait on a slow tag; each ends the session and
 * the relay in flight notices after its current exchange, checks before every APDU, and stops with one refused reply carrying no responses.
 * {@link Out} is called from whichever thread ended the session; the caller marshals it.
 */
public final class TagSession {
    public enum State { IDLE, WAITING, HELD }

    /** The held tag's transport; null when the tag has none an APDU can use (not ISO-DEP). */
    public interface Link { byte[] exchange(byte[] apdu) throws IOException; }

    /** Monotonic milliseconds (SystemClock.elapsedRealtime): a wall-clock change cannot stretch or end a window. */
    public interface Clock { long now(); }

    public interface Out {
        /** A tag is held. {@code opId} is the {@code tagSession} op id; {@code session} is the id minted for it. */
        void tag(String opId, String session, NdefReader.Tag tag);
        void apdu(String id, String session, List<String> responses, boolean refused);
        /** The session ended without a usable tag, or the tag went away, or the window closed. */
        void lost(String session);
        /** Reader mode should run for this session (true) or may stop (false). */
        void reader(boolean on);
        /** Call {@link #expire} at this time on the {@link Clock}; -1 cancels. */
        void deadline(long atMs);
        /** The held tag's hold must be fetched and checked (off the main thread); answer with {@link #holdResult}. */
        default void verify(String opId, String session, String holdId, String intent, String uid, long seq) {}
        /** The hold verified: the session is now {@code intent} with {@code lock} until {@code expiresAt} (epoch ms, capped). */
        default void hold(String opId, String session, String intent, String lock, long expiresAt) {}
        /** The hold was refused. */
        default void holdFailed(String opId, String session, String code) {}
        /** A step arrived at or after the verified window: refused {@code HOLD_EXPIRED}. */
        default void apduExpired(String id, String session, List<String> responses) { apdu(id, session, responses, true); }
    }

    private final Out out;
    private final Clock clock;
    private State state = State.IDLE;
    private String session;
    private String opId;
    private final Supplier<String> ids;
    private Intent intent;
    private long timeoutMs;
    private long deadline;
    private long windowEnd;
    private long generation;
    private Link link;
    private String chip = "unknown";
    private Integer ccSize;
    private Gate gate = Gate.fresh();
    private boolean gateProbed;
    /** E(RndB) of the AES authentication the card just answered; kept until the session ends or another 90 71 answers; Ev2ZeroKey.UNJUDGED for a non-16-byte part one. */
    private byte[] challenge;
    /** The page's {@code lock} request: it only narrows what a verified hold allows. */
    private boolean pageLock;
    /** The first hold id named fixes the session; null while none. */
    private String holdId;
    private String holdOpId;
    private boolean verified;
    private boolean opened;
    private boolean startedWrite;
    private Intent verifiedIntent;
    private TagLock lock = TagLock.NONE;
    private TagHold.Verdict last;
    private long verifySeq;
    private final KeyGate keys = new KeyGate();
    private String currentUid;

    /** The built-in NFC transport; a zero-key lift is allowed on it and on USB, never on Bluetooth or BLE. */
    public static final String TRANSPORT = "builtin";
    private String transport = TRANSPORT;

    /** Names the transport this session runs on; only the built-in NFC reader and USB may carry a zero-key lift. */
    public synchronized void transport(String name) { transport = name; }

    public TagSession(Out out, Clock clock, Supplier<String> ids) { this.out = out; this.clock = clock; this.ids = ids; }

    public synchronized State state() { return state; }

    /** An open session holds a write or program window. */
    public synchronized boolean windowed() { return state != State.IDLE && intent != Intent.READ; }

    /**
     * Arms a session. {@code wallNow} is the epoch time that {@code expires} is measured against; the deadline itself
     * runs on the {@link Clock}. False when refused: another session is open (the live session's own id is refused
     * silently, so the page and the shell cannot disagree about it), or a write or program window is wrong (after
     * {@code lost}). The page's {@code lock} request is never honoured: only a server hold fetched with the device
     * credential may allow it, and that fetch does not exist yet.
     */
    public synchronized boolean start(String id, String intentName, String hold, Long expires, boolean wantLock, long timeout, long wallNow) {
        if (state != State.IDLE && (id.equals(session) || id.equals(opId))) return false;
        Intent wanted = intentName == null ? Intent.READ : Intent.of(intentName);
        boolean windowed = wanted != null && wanted != Intent.READ;
        if (state != State.IDLE || wanted == null || timeout < 1
            || (windowed && (hold == null || hold.isEmpty() || hold.length() > 100 || expires == null || !ApduAllowList.programArmWindowOk(expires, wallNow)))) {
            out.lost(id);
            return false;
        }
        state = State.WAITING; session = id; opId = id; intent = wanted; generation++;
        pageLock = wantLock; holdId = windowed ? hold : null; holdOpId = id; verified = false; opened = windowed; startedWrite = windowed && wanted == Intent.WRITE; verifiedIntent = null; lock = TagLock.NONE; last = null; verifySeq++; keys.reset();
        timeoutMs = timeout; link = null; chip = "unknown"; ccSize = null; gate = Gate.fresh(); gateProbed = false; challenge = null;
        long wait = windowed ? Math.min(timeout, expires - wallNow) : timeout;
        deadline = clock.now() + wait;
        windowEnd = windowed ? clock.now() + (expires - wallNow) : 0;
        out.reader(true);
        out.deadline(deadline);
        return true;
    }

    /** The session generation; a tag opened under one is refused by {@link #found} once it has changed. */
    public synchronized long generation() { return generation; }

    /** The first tag arrived. {@code link} may be null for a tag APDUs cannot reach. False when it was not taken. */
    public synchronized boolean found(NdefReader.Tag tag, Link held, String tagChip, Integer cc) {
        return found(tag, held, tagChip, cc, generation);
    }

    /** As {@link #found(NdefReader.Tag, Link, String, Integer)}, refused when {@code openedIn} is not the current generation. */
    public synchronized boolean found(NdefReader.Tag tag, Link held, String tagChip, Integer cc, long openedIn) {
        if (state != State.WAITING || openedIn != generation) return false;
        if (expired()) { finish(true); return false; }
        currentUid = tag.uid();
        state = State.HELD; link = held; chip = tagChip == null ? "unknown" : tagChip; ccSize = cc;
        // A read holds for its timeout; a write or program holds until the window the page armed.
        deadline = intent == Intent.READ ? clock.now() + timeoutMs : windowEnd;
        session = ids.get();
        out.deadline(deadline);
        out.tag(opId, session, tag);
        if (intent != Intent.READ) { verifySeq++; out.verify(opId, session, holdId, intent.name().toLowerCase(java.util.Locale.ROOT), tag.uid(), verifySeq); }
        return true;
    }

    /** The intent the allow-list applies: the requested one only once a hold verified, else {@code read}. */
    private Intent effective() { return verified ? verifiedIntent : Intent.READ; }

    /**
     * {@code tagSessionHold}: upgrades the held {@code read} session to {@code intent}, or fetches the same hold again on an upgraded
     * {@code program} session. The first hold id fixes the session; another id, or a change of intent, ends it {@code HOLD_UNVERIFIED}.
     * A session started {@code write}, an unknown one and an ended one answer {@code SESSION_NOT_READ}.
     */
    public synchronized void holdOp(String op, String forSession, String hold, Long expires, String intentName, long wallNow) {
        Intent wanted = Intent.of(intentName);
        if (state != State.HELD || forSession == null || !forSession.equals(session) || startedWrite || wanted == null || wanted == Intent.READ) {
            out.holdFailed(op, forSession, "SESSION_NOT_READ");
            return;
        }
        if (verified && expired()) { refuse(op, TagHold.EXPIRED); return; }
        if (opened && (!hold.equals(holdId) || wanted != intent)) { refuse(op, TagHold.UNVERIFIED); return; }
        if (!opened) {
            if (expires == null || !ApduAllowList.programArmWindowOk(expires, wallNow)) { refuse(op, expires == null ? TagHold.UNVERIFIED : TagHold.EXPIRED); return; }
            intent = wanted; opened = true; holdId = hold;
            windowEnd = clock.now() + (expires - wallNow);
        }
        holdOpId = op;
        verifySeq++;
        out.verify(op, session, holdId, intent.name().toLowerCase(java.util.Locale.ROOT), currentUid, verifySeq);
    }

    /** The result of an {@link Out#verify}, ignored when the session moved on or a newer fetch was asked for; {@code wallNow} is the epoch time the verdict was made at. */
    public synchronized void holdResult(String forSession, long seq, TagHold.Verdict verdict, long wallNow) {
        if (state != State.HELD || seq != verifySeq || forSession == null || !forSession.equals(session)) return;
        if (!verdict.ok()) { refuse(holdOpId, verdict.code(), !verified && opened); return; }
        // A re-fetch keeps the purpose and the bind it held: a changed purpose or a changed or dropped bind is a different hold. Adding a bind is fine.
        if (verified && last != null && !(java.util.Objects.equals(last.purpose(), verdict.purpose()) && KeyGate.bindKept(last.bind(), verdict.bind()))) {
            refuse(holdOpId, TagHold.UNVERIFIED);
            return;
        }
        last = verdict; verified = true; verifiedIntent = intent;
        lock = intent == Intent.WRITE ? TagLock.effective(pageLock, verdict.lock()) : TagLock.NONE;
        keys.purpose(intent == Intent.PROGRAM ? verdict.purpose() : null);
        keys.lift(holdId, currentUid, verdict.bind(), clock.now() + Math.max(0, verdict.expiresAt() - wallNow));
        windowEnd = Math.min(windowEnd, clock.now() + Math.max(0, verdict.expiresAt() - wallNow));
        deadline = windowEnd;
        out.deadline(deadline);
        out.hold(holdOpId, session, intent.name().toLowerCase(java.util.Locale.ROOT), lock(verdict), verdict.expiresAt());
    }

    private static String lock(TagHold.Verdict v) { return v.lock().name().toLowerCase(java.util.Locale.ROOT); }

    /** A refused hold: nothing it would have unlocked stays; a {@code read} or {@code program} session ends, a {@code write} one keeps refusing steps. */
    private void refuse(String op, String code) { refuse(op, code, false); }

    /** {@code keep}: the first verdict of a start hold failed; the session stays {@code read}-like with its id fixed, and program frames are refused and end it. */
    private void refuse(String op, String code, boolean keep) {
        verified = false; verifiedIntent = null; lock = TagLock.NONE; last = null; keys.drop(); verifySeq++;
        String ended = session;
        out.holdFailed(op, ended, code);
        if (!keep && (intent != Intent.WRITE || !opened)) finish(true);
    }

    /** Sends the APDUs in order; stops at the first one refused, failed, expired, or answered outside 9000 and 9100. */
    public void apdus(String id, String forSession, List<String> apdus) {
        List<String> responses = new ArrayList<>();
        long mine;
        synchronized (this) {
            if (state == State.HELD && expired()) { String ended = session; boolean was = verified; finish(false); expiredReply(id, forSession, responses, was); out.lost(ended); return; }
            if (state != State.HELD || !forSession.equals(session) || link == null) { out.apdu(id, forSession, responses, true); return; }
            mine = generation;
        }
        if (!apdus.isEmpty() && apdus.get(0).startsWith("00")) probeType4(mine);
        for (String apdu : apdus) {
            byte[] frame;
            Link use;
            Options options;
            synchronized (this) {
                if (generation != mine || state != State.HELD) { out.apdu(id, forSession, List.of(), true); return; }
                if (expired()) { String ended = session; boolean was = verified; finish(false); expiredReply(id, forSession, responses, was); out.lost(ended); return; }
                Intent now = effective();
                options = new Options(false, chip, ccSize, lock, gate, keys.versionPending());
                int[] values = ApduAllowList.toBytes(apdu);
                // FF xx frames are reader pseudo-APDUs: the list allows them, a card never gets them.
                if (!ApduAllowList.isApduAllowed(apdu, now, options) || values[0] == 0xFF || (now == Intent.PROGRAM && !keys.admit(apdu))) {
                    keys.clearPending();
                    // A read or program session ends on any refusal (tagLost); only a write session keeps refusing steps.
                    if (intent == Intent.WRITE) { out.apdu(id, forSession, responses, true); return; }
                    endRefused(id, forSession, responses);
                    return;
                }
                // The one zero-key part 2 a verified blank hold pre-computed passes (blank-keying.md section 5); every other one ends the session.
                if (Ev2ZeroKey.isZeroKeyReply(challenge, values) && !(now == Intent.PROGRAM && keys.spend(challenge, values, currentUid, transport, clock.now()))) {
                    endRefused(id, forSession, responses);
                    return;
                }
                frame = bytes(apdu); use = link;
            }
            String response;
            try { response = ApduAllowList.hex(use.exchange(frame)); }
            catch (IOException | RuntimeException failure) {
                synchronized (this) {
                    if (generation != mine || state != State.HELD) { out.apdu(id, forSession, List.of(), true); return; }
                    String ended = session;
                    finish(false);
                    out.apdu(id, forSession, responses, true);
                    out.lost(ended);
                    return;
                }
            }
            synchronized (this) {
                if (generation != mine || state != State.HELD) { out.apdu(id, forSession, List.of(), true); return; }
                responses.add(response);
                byte[] c = Ev2ZeroKey.challengeOf(apdu, response);
                if (c != null) challenge = c;
                gate = ApduAllowList.observe(gate, apdu, response);
                if (effective() == Intent.READ) keys.observeRead(apdu, response);
            }
            if (!response.endsWith("9000") && !response.endsWith("9100")) break;
        }
        synchronized (this) {
            if (generation != mine || state != State.HELD) { out.apdu(id, forSession, List.of(), true); return; }
            out.apdu(id, forSession, responses, false);
        }
    }

    /**
     * Once per held tag, before the first ISO 7816 (Type 4) APDU of a write or program: DESFire {@code GetVersion}, answered by the NXP family and
     * ignored by other Type 4 tags. A probe that throws leaves the gate secure, so a Basic write is refused.
     */
    private void probeType4(long mine) {
        Link use;
        synchronized (this) {
            if (generation != mine || state != State.HELD || intent == Intent.READ || gateProbed || link == null) return;
            gateProbed = true;
            use = link;
        }
        String version;
        try { version = ApduAllowList.hex(use.exchange(new byte[] {(byte) 0x90, 0x60, 0, 0, 0})); }
        catch (IOException | RuntimeException unanswered) { version = ""; }
        synchronized (this) {
            if (generation == mine && state == State.HELD) gate = ApduAllowList.probe(gate, version);
        }
    }

    /** The page ended it ({@code tagSessionEnd}). Another session's id is ignored. */
    public synchronized void end(String forSession) { if (state != State.IDLE && forSession.equals(session)) finish(false); }

    /** The activity paused, the page went away, or the app is closing. Tells the page nothing: it is gone. */
    /** The id of the open session, or null when idle. */
    public synchronized String sessionId() { return state == State.IDLE ? null : session; }

    public synchronized void cancel() { if (state != State.IDLE) finish(false); }

    /** The activity paused: ends the session and tells the page, as iOS does when the app backgrounds. */
    public synchronized void cancelAndNotify() { if (state != State.IDLE) finish(true); }

    /** The timer fired. Ends the session when the deadline passed (and tells the page), else sets the timer again. */
    public synchronized void expire() {
        if (state == State.IDLE) return;
        if (expired()) finish(true);
        else out.deadline(deadline);
    }

    /** Where a write stands: inside its window, past it, or no longer this session. */
    public enum Window { OPEN, EXPIRED, GONE }

    /** What a write needs from the held tag's session; {@code generation} ties later {@link #window} checks to it. */
    public record Claim(long generation, String chip, Integer ccSize, TagLock lock) {
        public Claim(long generation, String chip, Integer ccSize) { this(generation, chip, ccSize, TagLock.NONE); }
    }

    /** The held {@code write} session {@code forSession}, or null (not held, another id, or not a write session). */
    public synchronized Claim claim(String forSession) {
        if (state != State.HELD || !verified || verifiedIntent != Intent.WRITE || forSession == null || !forSession.equals(session)) return null;
        return new Claim(generation, chip, ccSize, lock);
    }

    public synchronized Window window(long claimed) {
        if (state != State.HELD || generation != claimed) return Window.GONE;
        return expired() ? Window.EXPIRED : Window.OPEN;
    }

    /** The tag left mid-write: ends the session and tells the page. Ignored when the claim is stale. */
    public synchronized void tagLost(long claimed) {
        if (state == State.HELD && generation == claimed) finish(true);
    }

    /** A refused frame: the page has its one answer, then the session ends with {@code tagLost}. */
    private void endRefused(String id, String forSession, List<String> responses) {
        String ended = session;
        finish(false);
        out.apdu(id, forSession, responses, true);
        out.lost(ended);
    }

    private void expiredReply(String id, String forSession, List<String> responses, boolean wasVerified) {
        if (wasVerified) out.apduExpired(id, forSession, responses); else out.apdu(id, forSession, responses, true);
    }

    private boolean expired() { return state != State.IDLE && clock.now() >= deadline; }

    private void finish(boolean notify) {
        String ended = session;
        state = State.IDLE; session = null; opId = null; link = null; gate = Gate.fresh(); gateProbed = false; challenge = null; generation++;
        verified = false; verifiedIntent = null; lock = TagLock.NONE; last = null; holdId = null; opened = false; verifySeq++; keys.reset(); currentUid = null;
        out.deadline(-1);
        out.reader(false);
        if (notify) out.lost(ended);
    }

    private static byte[] bytes(String hex) {
        int[] values = ApduAllowList.toBytes(hex);
        byte[] out = new byte[values.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) values[i];
        return out;
    }
}
