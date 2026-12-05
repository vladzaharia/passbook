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
        state = State.HELD; link = held; chip = tagChip == null ? "unknown" : tagChip; ccSize = cc;
        // A read holds for its timeout; a write or program holds until the window the page armed.
        deadline = intent == Intent.READ ? clock.now() + timeoutMs : windowEnd;
        session = ids.get();
        out.deadline(deadline);
        out.tag(opId, session, tag);
        return true;
    }

    /** Sends the APDUs in order; stops at the first one refused, failed, expired, or answered outside 9000 and 9100. */
    public void apdus(String id, String forSession, List<String> apdus) {
        List<String> responses = new ArrayList<>();
        long mine;
        synchronized (this) {
            if (state == State.HELD && expired()) { String ended = session; finish(false); out.apdu(id, forSession, responses, true); out.lost(ended); return; }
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
                if (expired()) { String ended = session; finish(false); out.apdu(id, forSession, responses, true); out.lost(ended); return; }
                options = new Options(false, chip, ccSize, TagLock.NONE, gate);
                int[] values = ApduAllowList.toBytes(apdu);
                // FF xx frames are reader pseudo-APDUs: the list allows them, a card never gets them.
                if (!ApduAllowList.isApduAllowed(apdu, intent, options) || values[0] == 0xFF) { out.apdu(id, forSession, responses, true); return; }
                if (Ev2ZeroKey.isZeroKeyReply(challenge, values)) {
                    String ended = session;
                    finish(false);
                    out.apdu(id, forSession, responses, true);
                    out.lost(ended);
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
    public record Claim(long generation, String chip, Integer ccSize) {}

    /** The held {@code write} session {@code forSession}, or null (not held, another id, or not a write session). */
    public synchronized Claim claim(String forSession) {
        if (state != State.HELD || intent != Intent.WRITE || forSession == null || !forSession.equals(session)) return null;
        return new Claim(generation, chip, ccSize);
    }

    public synchronized Window window(long claimed) {
        if (state != State.HELD || generation != claimed) return Window.GONE;
        return expired() ? Window.EXPIRED : Window.OPEN;
    }

    /** The tag left mid-write: ends the session and tells the page. Ignored when the claim is stale. */
    public synchronized void tagLost(long claimed) {
        if (state == State.HELD && generation == claimed) finish(true);
    }

    private boolean expired() { return state != State.IDLE && clock.now() >= deadline; }

    private void finish(boolean notify) {
        String ended = session;
        state = State.IDLE; session = null; opId = null; link = null; gate = Gate.fresh(); gateProbed = false; challenge = null; generation++;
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
