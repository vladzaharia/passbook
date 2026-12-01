package im.plrs.passbook.reader;

import android.nfc.Tag;
import android.os.Handler;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.TagSession;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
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
    private static final int ID_MAX = 100;

    private final ReaderContext ctx;
    private final NfcController nfc;
    private final TagSession session = new TagSession(this);
    private final Handler handler;
    private boolean readNdef;
    private TagSessionIo.Held held;
    private final Runnable expiry = () -> session.expire(System.currentTimeMillis());

    TagSessionHandler(ReaderContext ctx, NfcController nfc) {
        this.ctx = ctx; this.nfc = nfc; handler = ctx.handler;
    }

    @Override public Set<String> ops() { return Set.of("tagSession", "apdu", "tagSessionEnd"); }
    @Override public List<String> features() { return nfc.supported() ? List.of(FEATURE) : List.of(); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (ctx.version() != 2 || !ctx.feature(FEATURE)) return;
        switch (message.optString("op")) {
            case "tagSession" -> start(message);
            case "apdu" -> relay(message);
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
        readNdef = !windowed;
        if (timeout > 60_000 || !nfc.available()) { sendLost(id); return; }
        if (session.start(id, intent, message.optString("hold", null), expires, message.optBoolean("lock"), timeout, System.currentTimeMillis())) {
            String prompt = message.optString("prompt");
            if (!prompt.isEmpty()) ctx.notice(prompt);
        }
    }

    private void relay(JSONObject message) {
        String id = message.optString("id"), forSession = message.optString("session");
        JSONArray array = message.optJSONArray("apdus");
        List<String> apdus = new ArrayList<>();
        for (int i = 0; array != null && i < array.length() && i <= 32; i++) apdus.add(array.optString(i));
        if (!validId(id) || !validId(forSession)) return;
        if (apdus.isEmpty() || apdus.size() > 32) { apdu(id, forSession, List.of(), true); return; }
        session.apdus(id, forSession, apdus, System.currentTimeMillis());
    }

    private static boolean validId(String id) { return !id.isEmpty() && id.length() <= ID_MAX; }

    /** Reader thread: connect and read, then hand the result to the main thread. */
    private void onTag(Tag tag) {
        boolean ndef = readNdef;
        TagSessionIo.Held opened = TagSessionIo.open(tag, ndef);
        if (opened == null) return;
        handler.post(() -> {
            held = opened;
            session.found(opened.info, opened.link, opened.chip, opened.ccSize, System.currentTimeMillis());
            if (session.state() != TagSession.State.HELD && held == opened) closeHeld();
        });
    }

    private void closeHeld() {
        TagSessionIo.Held closing = held;
        held = null;
        if (closing != null) closing.close();
    }

    // TagSession.Out

    @Override public void tag(String id, NdefReader.Tag tag) {
        JSONObject read = NfcHandler.tagJson(tag);
        ReaderContext.put(read, "source", "native");
        JSONObject event = ctx.message("tagSession");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", id); ReaderContext.put(event, "tag", read);
        ctx.send(event);
    }

    @Override public void apdu(String id, String forSession, List<String> responses, boolean refused) {
        JSONObject event = ctx.message("apdu");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", forSession);
        ReaderContext.put(event, "responses", new JSONArray(responses));
        if (refused) ReaderContext.put(event, "refused", "APDU_REFUSED");
        ctx.send(event);
    }

    @Override public void lost(String id) { sendLost(id); }

    private void sendLost(String id) {
        JSONObject event = ctx.message("tagLost");
        ReaderContext.put(event, "session", id);
        ctx.send(event);
    }

    @Override public void reader(boolean on) {
        if (on) { nfc.hold(this::onTag); return; }
        closeHeld();
        nfc.release();
    }

    @Override public void deadline(long atMs) {
        handler.removeCallbacks(expiry);
        if (atMs >= 0) handler.postDelayed(expiry, Math.max(0, atMs - System.currentTimeMillis()) + 1);
    }

    // Lifecycle: reader mode belongs to the resumed activity and the current page.

    @Override public void onHello() { session.cancel(); }
    @Override public void onReset() { session.cancel(); }
    @Override public void onPause() { session.cancel(); }
    @Override public void onRendererGone(boolean crashed) { session.cancel(); }
    @Override public void onDestroy() { session.cancel(); }
}
