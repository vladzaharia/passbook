package im.plrs.passbook.reader;

import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.webkit.CookieManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import im.plrs.passbook.reader.DeviceModePolicy.Profile;
import im.plrs.passbook.reader.DeviceModeRead.Identity;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONObject;

/**
 * Device modes (feature {@code deviceMode}, NX0d). The shell decides from its own read of {@code /scan/device/type}
 * ({@link DeviceModeReader}); the page's {@code deviceMode} op is only a hint to read now. The decisions live in
 * {@link DeviceModeController}; this is the Android glue: the OS lock, bars, the wake lock, the wipe and the events.
 */
final class DeviceModeHandler implements BridgeHandler, DeviceModeController.Host {
    private static final long POLL_MS = 5 * 60_000L;
    static final String HOME_ALIAS = ".HomeAlias";

    private final ReaderContext ctx;
    private final SecondaryDisplayHandler secondary;
    private final DeviceModeController controller;
    final LockTaskHandler lockTask;
    private final ExecutorService reads = Executors.newSingleThreadExecutor();
    private boolean reading;
    private boolean destroyed;
    private boolean again;
    private final List<String> againHints = new ArrayList<>();
    /** Hint ids that coalesced into one read: answered with the first id's event (review-a10 L3). */
    private final Map<String, List<String>> extraHints = new HashMap<>();
    private final LockPolicy lockPolicy = new LockPolicy();
    private boolean quiet;
    private final Delayer delayer;
    private final BlankWaiter blanks;
    private final SiteWipe siteWipe;
    private String lastLock;
    private final PowerReporter power;
    private final DeviceModeStore store;
    private final Runnable poll = new Runnable() {
        @Override public void run() { request((String) null); ctx.handler.postDelayed(this, POLL_MS); }
    };

    DeviceModeHandler(ReaderContext ctx, SecondaryDisplayHandler secondary) {
        this.ctx = ctx; this.secondary = secondary;
        store = new DeviceModeStore(ctx);
        power = new PowerReporter(ctx, this::eventsOpen);
        delayer = new Delayer() {
            @Override public void after(Runnable task, long delayMs) { ctx.handler.postDelayed(task, delayMs); }
            @Override public void cancel(Runnable task) { ctx.handler.removeCallbacks(task); }
        };
        blanks = new BlankWaiter(delayer);
        siteWipe = new SiteWipe(delayer);
        ctx.webHooks.pageFinished = url -> { if ("about:blank".equals(url)) blanks.blankFinished(); };
        controller = new DeviceModeController(this, store);
        ctx.wipeOwed = controller::wipeOwed;
        lockTask = new LockTaskHandler(ctx, controller::profile, this::checkLock, controller::wipeOwed);
    }

    @Override public Set<String> ops() { return Set.of("deviceMode"); }
    @Override public List<String> features() { return List.of("deviceMode", "power"); }

    /** Whether the active profile lets this message through; the router asks before any handler runs. */
    boolean allows(JSONObject message) {
        return DeviceModePolicy.isOpAllowed(controller.profile(), message.optString("op"), message.opt("intent"));
    }

    /** The active profile lets the page own the backlight; asked on every brightness op and ramp tick. */
    boolean allowsBrightness() { return DeviceModePolicy.isOpAllowed(controller.profile(), "brightness", null); }

    /** Cold start, before the first page load: the persisted lock applies from the stored type. */
    void coldStart() {
        migrateOrigin();
        controller.start();
        lockTask.policy().reconcile();
        lastLock = DeviceModeOs.lockState(ctx);
    }

    /** An identity stored before it carried an origin belongs to the config origin at first start (review-a10 H1). */
    private void migrateOrigin() {
        Identity stored = store.identity();
        Identity moved = DeviceModeController.migrated(stored, ctx.config.origin());
        if (stored != null && moved != stored) store.saveIdentity(moved);
    }

    /** Settings stay shut while locked or while an identity is stored: they are the way to repoint the shell. */
    boolean settingsRefused() { return controller.settingsRefused(); }

    /** The first URL to load: a locked shell starts on /scan whatever it was asked for (review-i8 L6). */
    static String lockedStart(boolean scanOnly, String first, String origin) {
        if (!scanOnly) return first;
        String path = null;
        try { path = first == null ? null : new java.net.URI(first).getPath(); }
        catch (java.net.URISyntaxException bad) { path = null; }
        boolean onScan = first != null && ReaderConfig.originOf(first).equals(origin) && PageGate.isScanPath(path);
        return onScan ? first : origin + "/scan";
    }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        String id = message.optString("id", null);
        request(id == null || id.isEmpty() ? null : id);
    }

    @Override public void onHello() {
        request((String) null);
        power.send(true);
    }
    @Override public void onPageStarted() { if (!quiet) request((String) null); }
    @Override public void onStart() { power.register(); }
    @Override public void onStop() { power.unregister(); }

    @Override public void onResume() {
        lockPolicy.foreground();
        controller.foreground();
        request((String) null);
        checkLock();
        ctx.handler.removeCallbacks(poll);
        ctx.handler.postDelayed(poll, POLL_MS);
        DeviceModeOs.refreshBars(ctx, controller.profile().barsHidden());
        ctx.awakeChanged.run();
    }

    @Override public void onPause() {
        ctx.handler.removeCallbacks(poll);
        ctx.awakeChanged.run();
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        if (!hasFocus) return;
        DeviceModeOs.refreshBars(ctx, controller.profile().barsHidden());
        checkLock();
    }

    @Override public void onDestroy() {
        destroyed = true;
        ctx.handler.removeCallbacks(poll);
        reads.shutdownNow();
    }

    // Reads: one at a time. A request that arrives mid-read queues one more; its hint id is kept.

    private void request(String hint) { request(hint == null ? List.of() : List.of(hint)); }

    private void request(List<String> hints) {
        if (ctx.config == null) return;
        String origin = ctx.config.origin();
        if (!DeviceModeReader.readable(origin)) {
            for (String hint : hints) emit(hint, null, null, null, false, "UNSUPPORTED");
            return;
        }
        if (reading) { again = true; againHints.addAll(hints); return; }
        reading = true;
        int generation = controller.generation();
        try {
            reads.execute(() -> {
                DeviceModeRead read = DeviceModeReader.read(origin);
                ctx.handler.post(() -> done(origin, read, hints, generation));
            });
        } catch (java.util.concurrent.RejectedExecutionException closed) { reading = false; }
    }

    void done(String origin, DeviceModeRead read, List<String> hints, int generation) {
        if (destroyed) return;
        reading = false;
        String first = hints.isEmpty() ? null : hints.get(0);
        if (hints.size() > 1) extraHints.put(first, new ArrayList<>(hints.subList(1, hints.size())));
        if (!readDone(origin, read, first, generation) && first != null) { extraHints.remove(first); }
        if (again) { again = false; List<String> next = new ArrayList<>(againHints); againHints.clear(); request(next); }
    }

    /** Applies a finished read when its origin is still the current one; false when it was about another server. */
    boolean readDone(String origin, DeviceModeRead read, String first) { return readDone(origin, read, first, controller.generation()); }

    boolean readDone(String origin, DeviceModeRead read, String first, int generation) {
        if (ctx.config == null || !origin.equals(ctx.config.origin())) return false;
        // No credential any more (unpaired or removed): a staff lock ends with it.
        if (generation != controller.generation()) { controller.onRead(read, first, generation); return true; }
        if (read.kind == DeviceModeRead.Kind.UNAUTHORIZED || read.kind == DeviceModeRead.Kind.NO_COOKIE) lockTask.policy().release();
        controller.onRead(read, first);
        if (read.kind == DeviceModeRead.Kind.TYPE) lockTask.typeConfirmed();
        return true;
    }

    // Host

    @Override public void teardown() {
        ctx.teardown.run();
        ctx.keepAwake.accept(false);
    }

    @Override public void blank(Runnable then) {
        quiet = true;
        blanks.arm(then);
        ctx.web.view.loadUrl("about:blank");
    }

    @Override public void wipe(Consumer<Boolean> done) {
        String origin = ctx.config.origin();
        CookieManager cookies = CookieManager.getInstance();
        siteWipe.run(new SiteWipe.Jar() {
            @Override public void removeAllCookies(Consumer<Boolean> next) { cookies.removeAllCookies(next::accept); }
            @Override public void flush() { cookies.flush(); }
            @Override public void deleteStorage() {
                ctx.web.invalidate();
                android.webkit.WebStorage.getInstance().deleteAllData();
                ctx.web.view.clearCache(true);
                ctx.web.view.clearHistory();
            }
            @Override public String cookies() { return cookies.getCookie(origin); }
        }, done);
    }

    @Override public long now() { return SystemClock.elapsedRealtime(); }

    @Override public void applyProfile(Profile profile) {
        boolean entering = profile.scanOnly() && !ctx.webHooks.scanOnly;
        ctx.webHooks.scanOnly = profile.scanOnly();
        if (entering && ctx.web != null) ctx.web.view.clearHistory();
        ctx.awake = profile.awake();
        secondary.setSecondariesOff(profile.secondariesOff());
        DeviceModeOs.refreshBars(ctx, profile.barsHidden());
        ctx.awakeChanged.run();
        ctx.profileApplied.run();
        DeviceModeOs.homeAlias(ctx, profile.locks() && ManagedConfig.dedicated(ctx.activity));
        lockTask.policy().profileApplied(profile);
        lockTask.readvertise();
    }

    @Override public boolean startLock() {
        String support = DeviceModeOs.lockSupport(ctx, lockPolicy);
        if ("none".equals(support)) return false;
        // Screen pinning asks the person first: ask once per foreground, and report no lock until they accept (L4).
        if (!"auto".equals(support) && !lockHeld() && !lockPolicy.mayPrompt()) return false;
        try { ctx.activity.startLockTask(); }
        catch (RuntimeException refused) { lockPolicy.probeRefused(); return false; }
        return "auto".equals(support) || lockHeld();
    }

    @Override public void endLock() {
        lockTask.policy().handOver();
        try { ctx.activity.stopLockTask(); }
        catch (RuntimeException none) { /* not locked */ }
        // The stop finishes later; a staff device that confirms its type meanwhile sees the lock as held, so look again.
        ctx.handler.postDelayed(lockTask::recheck, 600);
    }

    @Override public boolean lockHeld() { return !"none".equals(DeviceModeOs.lockState(ctx)); }

    @Override public void wipeFailed() {
        quiet = true;
        ctx.wipeFailed.run();
    }

    /** Reload on the error view: an owed wipe is retried instead of loading a page. */
    boolean retryWipe() { return controller.retryWipe(); }

    /** A verified wipe is still owed: nothing may load a page. */
    boolean wipePending() { return controller.wipeOwed(); }

    /** Cold start: runs the owed wipe before the first load. True when one ran (the caller loads nothing). */
    boolean resumeWipe() { return controller.resumeOwed(); }

    @Override public void loadScan() {
        quiet = false;
        ctx.web.load(ctx.config, ctx.config.origin() + "/scan");
        if (ctx.webHooks.scanOnly) ctx.web.view.clearHistory();
    }

    @Override public void emit(String id, String type, Long epoch, Boolean suspended, boolean ok, String code) {
        String lock = DeviceModeOs.lockState(ctx);
        lastLock = lock;
        List<String> extra = id == null ? null : extraHints.remove(id);
        if (!eventsOpen() || !ctx.feature("deviceMode")) return;
        send(id, type, epoch, suspended, ok, code, lock);
        if (extra != null) for (String other : extra) send(other, type, epoch, suspended, ok, code, lock);
    }

    private void send(String id, String type, Long epoch, Boolean suspended, boolean ok, String code, String lock) {
        JSONObject event = ctx.message("deviceMode");
        if (id != null) ReaderContext.put(event, "id", id);
        if (type != null) ReaderContext.put(event, "type", type);
        if (epoch != null) ReaderContext.put(event, "configEpoch", epoch.longValue());
        if (suspended != null) ReaderContext.put(event, "suspended", suspended.booleanValue());
        ReaderContext.put(event, "lock", lock);
        ReaderContext.put(event, "lockSupport", DeviceModeOs.lockSupport(ctx, lockPolicy));
        ReaderContext.put(event, "ok", ok);
        if (code != null) ReaderContext.put(event, "code", code);
        ctx.send(event);
    }

    /** Events go to a /scan document of the configured origin only (review-a10 L11). */
    private boolean eventsOpen() { return ctx.config != null && ctx.page.openFor(ctx.config.origin()); }

    // OS state

    /** Staff pinned or unpinned: say so, never act on it. */
    private void checkLock() {
        String now = DeviceModeOs.lockState(ctx);
        if (now.equals(lastLock)) return;
        lastLock = now;
        if (!eventsOpen() || !ctx.feature("deviceMode")) return;
        JSONObject event = ctx.message("lockChanged");
        ReaderContext.put(event, "lock", now);
        ReaderContext.put(event, "lockSupport", DeviceModeOs.lockSupport(ctx, lockPolicy));
        ctx.send(event);
    }
}
