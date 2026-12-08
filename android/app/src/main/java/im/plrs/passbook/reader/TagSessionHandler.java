package im.plrs.passbook.reader;

import android.nfc.Tag;
import android.os.Handler;
import android.os.SystemClock;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.TagHold;
import im.plrs.passbook.reader.protocol.TagSession;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Tag sessions on the built-in NFC (feature tagProgram): {@code tagSession}, {@code apdu}, {@code tagSessionEnd}.
 * The session rules live in {@link TagSession}; this only parses the page's messages and wires reader mode.
 * {@code frames}, {@code apdus} and {@code responses} are never logged or put in a crash report.
 * {@code tagCommand} and {@code tagWrite} belong to {@link TagWriteHandler}.
 */
final class TagSessionHandler implements BridgeHandler, TagSession.Out {
    private static final String FEATURE = "tagProgram";
    private static final String HOLD_FEATURE = "tagHold";
    private static final String LIFT_FEATURE = "tagBlankLift";
    private static final int ID_MAX = 100;

    private final ReaderContext ctx;
    private final NfcController nfc;
    private final TagSession session = new TagSession(this, SystemClock::elapsedRealtime, () -> UUID.randomUUID().toString());
    /** One at a time: a relay never overlaps another, and the main thread never waits on a tag. */
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** The hold fetch blocks on the network: its own thread, so a relay never waits behind it. */
    private final ExecutorService fetches = Executors.newSingleThreadExecutor();
    private final Handler handler;
    /** Written on main, read on the reader thread. */
    private volatile boolean readNdef;
    private TagSessionIo.Held held;
    private final Runnable expiry = session::expire;

    TagSessionHandler(ReaderContext ctx, NfcController nfc) {
        this.ctx = ctx; this.nfc = nfc; handler = ctx.handler;
        ctx.windowSource("tag", session::windowed);
    }

    TagSession session() { return session; }

    /** The held tag; read on the main thread. */
    TagSessionIo.Held held() { return held; }

    @Override public Set<String> ops() { return Set.of("tagSession", "apdu", "tagSessionEnd", "tagSessionHold"); }
    @Override public List<String> features() { return nfc.supported() ? List.of(FEATURE, HOLD_FEATURE, LIFT_FEATURE) : List.of(); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (ctx.version() != 2 || !ctx.feature(FEATURE)) return;
        switch (message.optString("op")) {
            case "tagSession" -> start(message);
            case "apdu" -> relay(message);
            case "tagSessionHold" -> hold(message);
            default -> session.end(message.optString("session"));
        }
    }

    private void start(JSONObject message) {
        String id = message.optString("id");
        if (!validId(id)) return;
        long timeout = message.optLong("timeoutMs");
        boolean windowed = !message.optString("intent", "read").equals("read");
        Long expires = message.has("expiresAt") && message.opt("expiresAt") instanceof Number number ? Long.valueOf(number.longValue()) : null;
        String intent = message.optString("intent", "read");
        if (windowed && !ctx.page.open()) { sendLost(id); return; }
        if (windowed && ctx.windowBusy("tag")) { sendLost(id); return; }
        readNdef = !windowed;
        if (timeout > 60_000 || !nfc.available()) { sendLost(id); return; }
        if (session.start(id, intent, message.optString("hold", null), expires, message.optBoolean("lock"), timeout, System.currentTimeMillis())) {
            String prompt = message.optString("prompt");
            if (!prompt.isEmpty()) ctx.notice(prompt);
        }
    }

    private void hold(JSONObject message) {
        String id = message.optString("id"), forSession = message.optString("session");
        if (!validId(id)) return;
        Long expires = message.opt("expiresAt") instanceof Number number ? Long.valueOf(number.longValue()) : null;
        String hold = message.optString("hold", "");
        if (!validId(forSession) || hold.isEmpty() || hold.length() > ID_MAX || !ctx.page.open()) { holdFailed(id, validId(forSession) ? forSession : id, "SESSION_NOT_READ"); return; }
        session.holdOp(id, forSession, hold, expires, message.optString("intent"), System.currentTimeMillis());
    }

    private void relay(JSONObject message) {
        String id = message.optString("id"), forSession = message.optString("session");
        JSONArray array = message.optJSONArray("apdus");
        List<String> apdus = new ArrayList<>();
        for (int i = 0; array != null && i < array.length() && i <= 32; i++) apdus.add(array.optString(i));
        if (!validId(id)) return;
        // Every apdu op gets exactly one reply, a stale or unknown session included.
        if (!validId(forSession) || apdus.isEmpty() || apdus.size() > 32) { apdu(id, validId(forSession) ? forSession : id, List.of(), true); return; }
        try { io.execute(() -> session.apdus(id, forSession, apdus)); }
        catch (RejectedExecutionException destroyed) { apdu(id, forSession, List.of(), true); }
    }

    private static boolean validId(String id) { return !id.isEmpty() && id.length() <= ID_MAX; }

    /** Reader thread: connect and read, then hand the result to the main thread. */
    private void onTag(Tag tag) {
        long openedIn = session.generation();
        boolean ndef = readNdef;
        TagSessionIo.Held opened = TagSessionIo.open(tag, ndef);
        if (opened == null) return;
        handler.post(() -> {
            // A second tag, or one that arrives after the session ended, is closed and never replaces the held one.
            if (session.found(opened.info, opened.link, opened.chip, opened.ccSize, openedIn)) held = opened;
            else opened.close();
        });
    }

    private void closeHeld() {
        TagSessionIo.Held closing = held;
        held = null;
        if (closing != null) closing.close();
    }

    // TagSession.Out

    @Override public void tag(String opId, String sessionId, NdefReader.Tag tag) { handler.post(() -> sendTag(opId, sessionId, tag)); }

    private void sendTag(String id, String sessionId, NdefReader.Tag tag) {
        JSONObject read = NfcHandler.tagJson(tag);
        ReaderContext.put(read, "source", "native");
        JSONObject event = ctx.message("tagSession");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", sessionId); ReaderContext.put(event, "tag", read);
        ctx.send(event);
    }

    @Override public void apdu(String id, String forSession, List<String> responses, boolean refused) {
        handler.post(() -> sendApdu(id, forSession, responses, refused ? "APDU_REFUSED" : null));
    }

    private void sendApdu(String id, String forSession, List<String> responses, String refused) {
        JSONObject event = ctx.message("apdu");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", forSession);
        ReaderContext.put(event, "responses", new JSONArray(responses));
        if (refused != null) ReaderContext.put(event, "refused", refused);
        ctx.send(event);
    }

    @Override public void verify(String opId, String sessionId, String holdId, String intent, String uid, long seq) {
        HoldVerifier.Source source = ctx.holds();
        try {
            fetches.execute(() -> {
                TagHold.Verdict verdict = HoldVerifier.verify(source, holdId, intent, uid, System::currentTimeMillis);
                handler.post(() -> session.holdResult(sessionId, seq, verdict, System.currentTimeMillis()));
            });
        } catch (RejectedExecutionException destroyed) { /* the app is closing: the session ends with it */ }
    }

    @Override public void hold(String opId, String sessionId, String intent, String lock, long expiresAt) {
        handler.post(() -> {
            JSONObject event = ctx.message("tagSessionHold");
            ReaderContext.put(event, "id", opId); ReaderContext.put(event, "session", sessionId);
            ReaderContext.put(event, "intent", intent); ReaderContext.put(event, "lock", lock); ReaderContext.put(event, "expiresAt", expiresAt);
            ctx.send(event);
        });
    }

    @Override public void holdFailed(String opId, String sessionId, String code) {
        handler.post(() -> {
            JSONObject event = ctx.message("tagHoldFailed");
            ReaderContext.put(event, "id", opId); ReaderContext.put(event, "session", sessionId); ReaderContext.put(event, "code", code);
            ctx.send(event);
        });
    }

    @Override public void apduExpired(String id, String forSession, List<String> responses) {
        handler.post(() -> sendApdu(id, forSession, responses, "HOLD_EXPIRED"));
    }

    @Override public void lost(String id) { handler.post(() -> sendLost(id)); }

    private void sendLost(String id) {
        JSONObject event = ctx.message("tagLost");
        ReaderContext.put(event, "session", id);
        ctx.send(event);
    }

    @Override public void reader(boolean on) {
        handler.post(() -> {
            if (on) {
                if (nfc.hold(this::onTag)) return;
                String id = session.sessionId();
                if (id == null) return;
                holdFailed(id, id, "NFC_UNAVAILABLE");
                session.cancel();
                return;
            }
            closeHeld();
            nfc.release();
        });
    }

    @Override public void deadline(long atMs) {
        handler.post(() -> {
            handler.removeCallbacks(expiry);
            if (atMs >= 0) handler.postDelayed(expiry, Math.max(0, atMs - SystemClock.elapsedRealtime()) + 1);
        });
    }

    // Lifecycle: reader mode belongs to the resumed activity and the current page.

    @Override public void onHello() { session.cancel(); }
    @Override public void onReset() { session.cancel(); }
    @Override public void onPause() { session.cancelAndNotify(); }
    @Override public void onRendererGone(boolean crashed) { session.cancel(); }
    @Override public void onDestroy() { session.cancel(); io.shutdownNow(); fetches.shutdownNow(); }
}
