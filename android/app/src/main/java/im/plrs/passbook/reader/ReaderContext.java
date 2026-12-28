package im.plrs.passbook.reader;

import android.app.Activity;
import android.content.Intent;
import android.os.Handler;
import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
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
    /** Extension points for the WebView; they survive a rebuilt surface. */
    final WebSurface.Hooks webHooks = new WebSurface.Hooks();
    /** Which document may use the privileged ops; fed by the surface. */
    final PageGate page = new PageGate(BuildConfig.DEV_ORIGIN);
    private ActivityResultLauncher<Intent> auxLauncher;
    private Consumer<ActivityResult> auxDone;
    /** The current surface; null in tests. */
    WebSurface web;
    /** The hold fetch (A11); tests replace it. Null answers nothing: every hold is unverified. */
    volatile HoldVerifier.Source holdSource;
    /** The source for the configured origin, or one that answers nothing. */
    HoldVerifier.Source holds() {
        HoldVerifier.Source set = holdSource;
        if (set != null) return set;
        ReaderConfig now = config;
        return now == null ? (id, uid) -> null : HoldVerifier.live(now.origin());
    }
    /** Sends a {@code capabilities} event; set by the hardware handler. */
    Runnable report = () -> { };
    /** The current {@code capabilities.layout}; set by the layout reporter. */
    Supplier<JSONObject> layout = () -> null;
    /** The current {@code capabilities.customerDisplay}; set by the secondary display handler. */
    Supplier<JSONObject> customerDisplay = () -> {
        JSONObject off = new JSONObject();
        put(off, "supported", false); put(off, "available", false); put(off, "active", false);
        return off;
    };
    /** {@code display} hardware entries for the secondary regions; set by the secondary display handler. */
    Supplier<List<Hardware.Entry>> displayHardware = List::of;
    /** Re-sends the {@code displays} event; set by the layout reporter. */
    Runnable displaysChanged = () -> { };
    /** Keeps the screen on while true; set by the activity. */
    Consumer<Boolean> keepAwake = on -> { };
    /** Ends the page session (router reset); set by the activity. */
    Runnable teardown = () -> { };
    /** Shows the native error view with Reload while a failed wipe keeps the page blank; set by the activity. */
    Runnable wipeFailed = () -> { };
    /** A verified wipe is still owed: no page may load (review-a10 N1). */
    BooleanSupplier wipeOwed = () -> false;
    /** How long the screen stays awake for the active device profile. */
    DeviceModePolicy.Awake awake = DeviceModePolicy.Awake.ARMED;
    /** Re-applies the wake lock after {@link #awake} changed; set by the activity. */
    Runnable awakeChanged = () -> { };
    /** A device profile was applied; set by the brightness handler so a profile that does not own the backlight takes it back. */
    Runnable profileApplied = () -> { };
    /** An external transport (USB or BLE) started or settled a write or keying window; set to the NFC controller. */
    java.util.function.BiConsumer<String, Boolean> externalWrite = (source, open) -> { };
    /** The device type last applied (scanner, operator, customer, kiosk, monitor); set by the device mode handler. */
    String deviceType = "scanner";
    /** The device type changed: scanning re-evaluates what the built-in reader reads. */
    Runnable deviceChanged = () -> { };
    /** Feature names the router advertises; set once the router exists. */
    Supplier<List<String>> features = List::of;

    /** Who may hold a windowed ({@code write} or {@code program}) arm, each answering whether it holds one now. */
    private final Map<String, BooleanSupplier> windows = new HashMap<>();

    ReaderContext(Activity activity, Handler handler, Ui ui) {
        this.activity = activity; this.handler = handler; this.ui = ui;
        webHooks.pageStarted = page;
    }

    @Override public boolean send(JSONObject message) { return out.send(message); }
    @Override public int version() { return out.version(); }
    @Override public boolean feature(String name) { return out.feature(name); }
    @Override public boolean isReady() { return out.isReady(); }

    /** Runs when a WebView surface is attached, before it loads: set up listeners and scripts that must see the first page. */
    volatile Runnable webAttached = () -> { };

    void setWeb(WebSurface surface) { web = surface; out = surface; page.live(surface.view::getUrl); webAttached.run(); }

    /** Registers the launcher behind {@link #startAux}. Call from {@code onCreate}, before the activity is STARTED. */
    void bindActivity(ComponentActivity host) {
        auxLauncher = host.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            Consumer<ActivityResult> done = auxDone;
            auxDone = null;
            if (done != null) done.accept(result);
        });
    }

    /** Starts {@link AuxActivity} with one string extra; {@code done} gets its result. One at a time. */
    void startAux(String extraName, String extraValue, Consumer<ActivityResult> done) {
        if (auxLauncher == null) throw new IllegalStateException("bindActivity was not called");
        if (auxDone != null) throw new IllegalStateException("AuxActivity is already open");
        auxDone = done;
        auxLauncher.launch(new Intent(activity, AuxActivity.class).putExtra(extraName, extraValue));
    }

    /** Registers a source of windowed arms under {@code owner}; {@code open} says whether it holds one. */
    void windowSource(String owner, BooleanSupplier open) { windows.put(owner, open); }

    /** True when a source other than {@code requester} holds a windowed arm: built-in NFC and USB readers never write at once. */
    boolean windowBusy(String requester) {
        for (Map.Entry<String, BooleanSupplier> source : windows.entrySet()) {
            if (!source.getKey().equals(requester) && source.getValue().getAsBoolean()) return true;
        }
        return false;
    }

    /** The foreground activity shows a document on the configured trusted origin: the gate for admin plumbing (any path). */
    /** A locked device mode (kiosk, customer, monitor): nothing leaves the scanner: no print, share or download. */
    boolean scanOnly() { return webHooks.scanOnly; }

    boolean trustedPage() { return foreground && config != null && page.trustedPage(config.origin()); }

    void notice(String text) { ui.notice(text); }

    JSONObject message(String event) {
        JSONObject json = new JSONObject(); put(json, "version", version()); put(json, "event", event); return json;
    }
    static void put(JSONObject json, String key, Object value) {
        try { json.put(key, value); }
        catch (JSONException exception) { throw new IllegalArgumentException("Invalid bridge message", exception); }
    }
    static String fingerprint(byte[] value) {
        try { return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(value)); }
        catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
}
