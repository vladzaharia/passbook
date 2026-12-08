package im.plrs.passbook.reader;

import android.content.pm.PackageManager;
import android.os.SystemClock;
import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ReaderArms;
import im.plrs.passbook.reader.protocol.ReaderCard;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * External NFC readers (feature nfcReaders): the reader ops and events of {@code reader-bridge.ts}. USB (ACS CCID) is
 * served here; Bluetooth pairing answers READER_UNSUPPORTED. Intents are enforced natively: {@code read} always, and
 * {@code write} or {@code program} only while an armed hold has not expired, one reader at a time ({@link ReaderArms}).
 * {@code apdus} and {@code responses} are never logged or put in a crash report.
 */
final class ReadersHandler implements BridgeHandler, UsbReaders.Sink {
    private static final String FEATURE = "nfcReaders";
    private static final String HOLD_FEATURE = "readerHold";
    private static final String LIFT_FEATURE = "tagBlankLift";
    private static final int ID_MAX = 100;
    private static final long DEBOUNCE_MS = 200;
    private static final long WINDOW_POLL_MS = 250;

    private final ReaderContext ctx;
    private final ReaderArms arms = new ReaderArms();
    /** Session id to the reader that opened it, so an apdu or done op reaches the right slot. */
    private final Map<String, String> sessions = new HashMap<>();
    private UsbReaders usb;
    private final Runnable sendReaders = this::sendReaders;
    private final Runnable syncWindow = this::syncWindow;

    ReadersHandler(ReaderContext ctx) {
        this.ctx = ctx;
        ctx.windowSource("usb", () -> arms.writer(SystemClock.elapsedRealtime()) != null);
    }

    /** Only a device with USB host can run a reader; the feature is advertised only then. */
    private boolean supported() {
        PackageManager packages = ctx.activity.getPackageManager();
        return packages != null && packages.hasSystemFeature(PackageManager.FEATURE_USB_HOST);
    }

    private UsbReaders usb() {
        if (usb == null && supported()) usb = new UsbReaders(ctx.activity, ctx.handler, this, arms);
        return usb;
    }

    @Override public Set<String> ops() {
        return Set.of("readerDiscover", "readerPair", "readerForget", "readerMode", "readerArm", "readerApdu", "readerCardDone");
    }
    @Override public List<String> features() {
        boolean trusted = ctx.config != null && TrustedOrigin.isTrusted(ctx.config.origin());
        return trusted && supported() && usb() != null && usb().available() ? List.of(FEATURE, HOLD_FEATURE, LIFT_FEATURE) : List.of();
    }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (ctx.version() != 2 || !ctx.feature(FEATURE) || usb() == null) return;
        if (!ctx.page.open()) {
            if (message.optString("op").equals("readerApdu") && valid(message.optString("id"))) apdu(message.optString("id"), valid(message.optString("session")) ? message.optString("session") : message.optString("id"), List.of(), true, null);
            return;
        }
        switch (message.optString("op")) {
            case "readerDiscover", "readerPair" -> unsupported(message.optString("id"));
            case "readerMode" -> modeSet(message.optString("id"), message.optString("reader"));
            case "readerForget" -> forget(message.optString("reader"));
            case "readerArm" -> arm(message);
            case "readerApdu" -> relay(message);
            default -> done(message.optString("session"));
        }
    }

    private static boolean valid(String id) { return !id.isEmpty() && id.length() <= ID_MAX; }

    private void unsupported(String id) {
        if (!valid(id)) return;
        JSONObject event = ctx.message("readerError");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "code", "READER_UNSUPPORTED");
        ctx.send(event);
    }

    /** The keyboard-mode switch rewrites the reader's own interface setting; the app does not do it (design D10), so it says no. */
    private void modeSet(String id, String reader) {
        if (!valid(id) || !valid(reader)) return;
        JSONObject event = ctx.message("readerModeSet");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "reader", reader); ReaderContext.put(event, "ok", false);
        ctx.send(event);
    }

    private void forget(String reader) {
        UsbReaders.Reader found = valid(reader) ? usb().find(reader) : null;
        if (found == null) return;
        sessions.values().removeIf(reader::equals);
        usb().forget(found);
    }

    private void arm(JSONObject message) {
        String reader = message.optString("reader");
        if (!valid(reader)) return;
        UsbReaders.Reader found = usb().find(reader);
        if (found == null || found.device == null) { readerError(reader, "READER_NOT_FOUND"); return; }
        Intent intent = switch (message.optString("intent")) {
            case "read" -> Intent.READ;
            case "write" -> Intent.WRITE;
            case "program" -> Intent.PROGRAM;
            default -> null;
        };
        if (intent != null && intent != Intent.READ && ctx.windowBusy("usb")) { readerError(reader, "APDU_REFUSED"); return; }
        String hold = message.optString("hold", null);
        String named = message.optString("session", "");
        boolean windowed = intent != null && intent != Intent.READ;
        if (windowed && !HoldVerifier.validHoldId(hold)) {
            // A hold frame without a usable id on a live card session ends it, as any refused hold frame does.
            if (!named.isEmpty() && valid(named) && reader.equals(sessions.get(named)) && found.card() != null) found.submit(() -> { if (found.card() != null) found.card().failHold(named, "HOLD_UNVERIFIED"); });
            else holdFailed(reader, named.isEmpty() ? null : named, "HOLD_UNVERIFIED");
            return;
        }
        long expires = message.opt("expiresAt") instanceof Number number ? number.longValue() : 0;
        ReaderCard live = found.card();
        if (windowed && !named.isEmpty() && valid(named) && live != null && live.upgraded() && reader.equals(sessions.get(named))) {
            // A hold fetched again on a session that already holds one: verified in place, never re-armed.
            String intentName = message.optString("intent");
            found.submit(() -> { if (found.card() != null) found.card().refetchHold(named, hold, intentName); });
            return;
        }
        ReaderArms.Result result = arms.arm(reader, intent, hold, expires, System.currentTimeMillis(), SystemClock.elapsedRealtime(), message.optBoolean("lock"));
        if (!result.ok()) { readerError(reader, "APDU_REFUSED"); readers(); return; }
        readers();
        if (windowed && !named.isEmpty()) {
            // A card is already on the reader: its UID is read by the shell and the hold verified against it now.
            if (!valid(named) || !reader.equals(sessions.get(named)) || found.card() == null) { arms.drop(reader); holdFailed(reader, valid(named) ? named : null, "SESSION_NOT_READ"); return; }
            found.submit(() -> { if (found.card() != null) found.card().checkHold(named, true); });
        }
    }

    @Override public ReaderCard.Holds holds() {
        return (holdId, intent, uid) -> HoldVerifier.verify(ctx.holds(), holdId, intent, uid, System::currentTimeMillis);
    }

    @Override public void hold(String reader, String session, String intent, String lock, long expiresAt) {
        JSONObject event = ctx.message("readerHold");
        ReaderContext.put(event, "reader", reader); ReaderContext.put(event, "intent", intent);
        if (session != null) ReaderContext.put(event, "session", session);
        ReaderContext.put(event, "lock", lock); ReaderContext.put(event, "expiresAt", expiresAt);
        ctx.send(event);
    }

    @Override public void holdFailed(String reader, String session, String code) {
        JSONObject event = ctx.message("readerHoldFailed");
        ReaderContext.put(event, "reader", reader);
        if (session != null) ReaderContext.put(event, "session", session);
        ReaderContext.put(event, "code", code);
        ctx.send(event);
    }

    @Override public void apduExpired(String id, String session, List<String> responses) {
        JSONObject event = ctx.message("readerApdu");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", session);
        ReaderContext.put(event, "responses", new JSONArray(responses));
        ReaderContext.put(event, "refused", "HOLD_EXPIRED");
        ctx.send(event);
    }

    private void relay(JSONObject message) {
        String id = message.optString("id"), forSession = message.optString("session");
        JSONArray array = message.optJSONArray("apdus");
        List<String> apdus = new ArrayList<>();
        for (int i = 0; array != null && i < array.length() && i <= 32; i++) apdus.add(array.optString(i));
        if (!valid(id)) return;
        // Every apdu op gets exactly one reply, a stale or unknown session included.
        UsbReaders.Reader owner = valid(forSession) && !apdus.isEmpty() && apdus.size() <= 32 ? usb().find(sessions.getOrDefault(forSession, "")) : null;
        if (owner == null || owner.card() == null) { apdu(id, valid(forSession) ? forSession : id, List.of(), true, null); return; }
        owner.submit(() -> { if (owner.card() != null) owner.card().apdus(id, forSession, apdus); });
    }

    private void done(String session) {
        String owner = sessions.remove(session);
        UsbReaders.Reader found = owner == null ? null : usb().find(owner);
        if (found != null) found.submit(() -> { if (found.card() != null) found.card().done(session); });
    }

    // UsbReaders.Sink, main thread.

    /** Built-in reader mode is off for as long as a USB write or keying window is open, and comes back when it settles. */
    private void syncWindow() {
        ctx.handler.removeCallbacks(syncWindow);
        boolean open = arms.writer(SystemClock.elapsedRealtime()) != null;
        ctx.externalWrite.accept(open);
        if (open) ctx.handler.postDelayed(syncWindow, WINDOW_POLL_MS);
    }

    @Override public void readers() {
        syncWindow();
        ctx.handler.removeCallbacks(sendReaders);
        ctx.handler.postDelayed(sendReaders, DEBOUNCE_MS);
    }

    private void sendReaders() {
        if (usb == null) return;
        JSONArray list = new JSONArray();
        for (UsbReaders.Reader reader : usb.list()) list.put(state(reader));
        JSONObject event = ctx.message("readers");
        ReaderContext.put(event, "readers", list);
        ctx.send(event);
    }

    private JSONObject state(UsbReaders.Reader reader) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "id", reader.id); ReaderContext.put(json, "model", reader.model);
        ReaderContext.put(json, "transport", "usb"); ReaderContext.put(json, "state", reader.shownState());
        ReaderContext.put(json, "active", reader.id.equals(arms.active()));
        ReaderContext.put(json, "mode", "app"); ReaderContext.put(json, "pinned", false); ReaderContext.put(json, "pinnedBy", "device");
        ReaderContext.put(json, "passThrough", reader.passThrough);
        if (reader.label != null) ReaderContext.put(json, "label", reader.label);
        if (reader.firmware != null) ReaderContext.put(json, "firmware", reader.firmware);
        if (reader.code != null) ReaderContext.put(json, "code", reader.code);
        return json;
    }

    @Override public void card(String reader, String session, String atr) {
        sessions.put(session, reader);
        JSONObject event = ctx.message("readerCard");
        ReaderContext.put(event, "reader", reader); ReaderContext.put(event, "session", session); ReaderContext.put(event, "atr", atr);
        ctx.send(event);
    }

    @Override public void cardGone(String reader, String session) {
        sessions.remove(session);
        JSONObject event = ctx.message("readerCardGone");
        ReaderContext.put(event, "reader", reader); ReaderContext.put(event, "session", session);
        ctx.send(event);
    }

    @Override public void apdu(String id, String session, List<String> responses, boolean refused, String code) {
        JSONObject event = ctx.message("readerApdu");
        ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", session);
        ReaderContext.put(event, "responses", new JSONArray(responses));
        if (refused) ReaderContext.put(event, "refused", "APDU_REFUSED");
        if (code != null) ReaderContext.put(event, "code", code);
        ctx.send(event);
    }

    private void readerError(String reader, String code) {
        JSONObject event = ctx.message("readerError");
        ReaderContext.put(event, "reader", reader); ReaderContext.put(event, "code", code);
        ctx.send(event);
    }

    // Lifecycle: reader access belongs to the resumed activity and the current page.

    @Override public void onResume() { if (usb() != null) usb().resume(); }
    @Override public void onPause() { end(); if (usb != null) usb.pause(); }
    @Override public void onHello() { end(); readers(); }
    @Override public void onReset() { end(); }
    @Override public void onRendererGone(boolean crashed) { end(); }
    @Override public void onDestroy() { end(); if (usb != null) usb.destroy(); ctx.handler.removeCallbacks(sendReaders); ctx.handler.removeCallbacks(syncWindow); ctx.externalWrite.accept(false); }

    private void end() {
        sessions.clear();
        if (usb != null) usb.cancelSessions();
    }
}
