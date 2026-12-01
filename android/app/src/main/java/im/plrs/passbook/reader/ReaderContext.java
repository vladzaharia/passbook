package im.plrs.passbook.reader;

import android.app.Activity;
import android.os.Handler;
import android.util.Base64;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.List;
import java.util.function.Supplier;
import org.json.JSONException;
import org.json.JSONObject;

/** State and seams shared by handlers. It is also the {@link BridgeEmitter} they use; the page behind it can be replaced. */
final class ReaderContext implements BridgeEmitter {
    /** The native status line and scan button. */
    interface Ui {
        void notice(String text);
        void noticeColor(int color);
        void scanLabel(String text);
    }
    private static final BridgeEmitter NONE = new BridgeEmitter() {
        @Override public boolean send(JSONObject message) { return false; }
        @Override public int version() { return 1; }
        @Override public boolean feature(String name) { return false; }
        @Override public boolean isReady() { return false; }
    };

    final Activity activity;
    final Handler handler;
    final Ui ui;
    ReaderConfig config;
    boolean foreground;
    boolean configuring;
    /** Where events go: the current WebSurface in the app, a capture in tests. */
    BridgeEmitter out = NONE;
    /** The current surface; null in tests. */
    WebSurface web;
    /** Sends a {@code capabilities} event; set by the hardware handler. */
    Runnable report = () -> { };
    /** Feature names the router advertises; set once the router exists. */
    Supplier<List<String>> features = List::of;

    ReaderContext(Activity activity, Handler handler, Ui ui) {
        this.activity = activity; this.handler = handler; this.ui = ui;
    }

    @Override public boolean send(JSONObject message) { return out.send(message); }
    @Override public int version() { return out.version(); }
    @Override public boolean feature(String name) { return out.feature(name); }
    @Override public boolean isReady() { return out.isReady(); }

    void setWeb(WebSurface surface) { web = surface; out = surface; }

    void notice(String text) { ui.notice(text); }

    JSONObject message(String event) {
        JSONObject json = new JSONObject(); put(json, "version", version()); put(json, "event", event); return json;
    }
    static void put(JSONObject json, String key, Object value) {
        try { json.put(key, value); }
        catch (JSONException exception) { throw new IllegalArgumentException("Invalid bridge message", exception); }
    }
    static String fingerprint(byte[] value) {
        try { return Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(value), Base64.NO_WRAP); }
        catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
}
