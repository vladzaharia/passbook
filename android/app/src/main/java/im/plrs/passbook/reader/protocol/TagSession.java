package im.plrs.passbook.reader.protocol;

import im.plrs.passbook.reader.protocol.ApduAllowList.Gate;
import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ApduAllowList.Options;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * One tag session: arm, hold the first tag, relay allow-listed APDUs, end. Pure: the NFC stack sits behind
 * {@link Link} and {@link Out}, so the JVM tests drive it with fakes. The session id is the {@code tagSession} op id.
 * The native layer bounds the window itself: {@code write} and {@code program} need a hold and an {@code expiresAt}
 * inside {@link ApduAllowList#programArmWindowOk}, and nothing is relayed after it. The page's hold is not checked
 * here (the server does that). APDUs and their responses are never logged.
 */
public final class TagSession {
    public enum State { IDLE, WAITING, HELD }

    /** The held tag's transport; null when the tag has none an APDU can use (not ISO-DEP). */
    public interface Link { byte[] exchange(byte[] apdu) throws IOException; }

    public interface Out {
        void tag(String session, NdefReader.Tag tag);
        void apdu(String id, String session, List<String> responses, boolean refused);
        /** The session ended without a usable tag, or the tag went away, or the window closed. */
        void lost(String session);
        /** Reader mode should run for this session (true) or may stop (false). */
        void reader(boolean on);
        /** Call {@link #expire} at this time (ms, the clock {@code start} uses); -1 cancels. */
        void deadline(long atMs);
    }

    private final Out out;
    private State state = State.IDLE;
    private String session;
    private Intent intent;
    private boolean lock;
    private long expiresAt;
    private long timeoutMs;
    private long deadline;
    private Link link;
    private String chip = "unknown";
    private Integer ccSize;
    private Gate gate = Gate.fresh();

    public TagSession(Out out) { this.out = out; }

    public State state() { return state; }

    /** Arms a session. False (after {@code lost}) when refused: another is open, or a write or program window is wrong. */
    public boolean start(String id, String intentName, String hold, Long expires, boolean wantLock, long timeout, long now) {
        Intent wanted = intentName == null ? Intent.READ : Intent.of(intentName);
        boolean windowed = wanted != null && wanted != Intent.READ;
        if (state != State.IDLE || wanted == null || timeout < 1
            || (windowed && (hold == null || hold.isEmpty() || expires == null || !ApduAllowList.programArmWindowOk(expires, now)))) {
            out.lost(id);
            return false;
        }
        state = State.WAITING; session = id; intent = wanted; lock = wantLock && wanted == Intent.WRITE;
        expiresAt = windowed ? expires : 0; timeoutMs = timeout; link = null; chip = "unknown"; ccSize = null; gate = Gate.fresh();
        deadline = windowed ? Math.min(now + timeout, expiresAt) : now + timeout;
        out.reader(true);
        out.deadline(deadline);
        return true;
    }

    /** The first tag arrived. {@code link} may be null for a tag APDUs cannot reach. */
    public void found(NdefReader.Tag tag, Link held, String tagChip, Integer cc, long now) {
        if (state != State.WAITING) return;
        if (expired(now)) { finish(true); return; }
        state = State.HELD; link = held; chip = tagChip == null ? "unknown" : tagChip; ccSize = cc;
        deadline = intent == Intent.READ ? now + timeoutMs : expiresAt;
        out.deadline(deadline);
        out.tag(session, tag);
    }

    /** Sends the APDUs in order; stops at the first one refused, failed, or answered outside 9000 and 9100. */
    public void apdus(String id, String forSession, List<String> apdus, long now) {
        List<String> responses = new ArrayList<>();
        if (state == State.HELD && expired(now)) finish(true);
        if (state != State.HELD || !forSession.equals(session) || link == null) { out.apdu(id, forSession, responses, true); return; }
        for (String apdu : apdus) {
            Options options = new Options(false, chip, ccSize, lock, gate);
            if (!ApduAllowList.isApduAllowed(apdu, intent, options)) { out.apdu(id, forSession, responses, true); return; }
            String response;
            try { response = ApduAllowList.hex(link.exchange(bytes(apdu))); }
            catch (IOException | RuntimeException failure) { finish(true); return; }
            responses.add(response);
            gate = ApduAllowList.observe(gate, apdu, response);
            if (!response.endsWith("9000") && !response.endsWith("9100")) break;
        }
        out.apdu(id, forSession, responses, false);
    }

    /** The page ended it ({@code tagSessionEnd}). Another session's id is ignored. */
    public void end(String forSession) { if (state != State.IDLE && forSession.equals(session)) finish(false); }

    /** The activity paused, the page went away, or the app is closing. Tells the page nothing: it is gone. */
    public void cancel() { if (state != State.IDLE) finish(false); }

    /** The deadline passed. Tells the page. */
    public void expire(long now) { if (expired(now)) finish(true); }

    private boolean expired(long now) { return state != State.IDLE && now >= deadline; }

    private void finish(boolean notify) {
        String ended = session;
        state = State.IDLE; session = null; link = null; gate = Gate.fresh();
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
