package im.plrs.passbook.reader;

import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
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
@SuppressLint("ApplySharedPref") // The lock marker and identity must survive a kill right after a change: commit, not apply.
final class DeviceModeHandler implements BridgeHandler, DeviceModeController.Host, DeviceModeController.Store {
    private static final long POLL_MS = 5 * 60_000L;
    private static final long POWER_MS = 60_000L;
    private static final String PREFS = "devicemode";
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
    private long lastPower = -POWER_MS;
    private BroadcastReceiver battery;
    private PowerManager.OnThermalStatusChangedListener thermalListener;
    private int lastPct = -1;
    private boolean lastCharging;
    private final Runnable poll = new Runnable() {
        @Override public void run() { request((String) null); ctx.handler.postDelayed(this, POLL_MS); }
    };

    DeviceModeHandler(ReaderContext ctx, SecondaryDisplayHandler secondary) {
        this.ctx = ctx; this.secondary = secondary;
        delayer = new Delayer() {
            @Override public void after(Runnable task, long delayMs) { ctx.handler.postDelayed(task, delayMs); }
            @Override public void cancel(Runnable task) { ctx.handler.removeCallbacks(task); }
        };
        blanks = new BlankWaiter(delayer);
        siteWipe = new SiteWipe(delayer);
        ctx.webHooks.pageFinished = url -> { if ("about:blank".equals(url)) blanks.blankFinished(); };
        controller = new DeviceModeController(this, this);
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
        lastLock = lockState();
    }

    /** An identity stored before it carried an origin belongs to the config origin at first start (review-a10 H1). */
    private void migrateOrigin() {
        Identity stored = identity();
        Identity moved = DeviceModeController.migrated(stored, ctx.config.origin());
        if (stored != null && moved != stored) saveIdentity(moved);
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
        sendPower(true);
    }
    @Override public void onPageStarted() { if (!quiet) request((String) null); }
    @Override public void onStart() { registerBattery(); }
    @Override public void onStop() { unregisterBattery(); }

    @Override public void onResume() {
        lockPolicy.foreground();
        controller.foreground();
        request((String) null);
        checkLock();
        ctx.handler.removeCallbacks(poll);
        ctx.handler.postDelayed(poll, POLL_MS);
        refreshBars();
        ctx.awakeChanged.run();
    }

    @Override public void onPause() {
        ctx.handler.removeCallbacks(poll);
        ctx.awakeChanged.run();
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        if (!hasFocus) return;
        refreshBars();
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
        refreshBars();
        ctx.awakeChanged.run();
        ctx.profileApplied.run();
        homeAlias(profile.locks() && ManagedConfig.dedicated(ctx.activity));
        lockTask.policy().profileApplied(profile);
        lockTask.readvertise();
    }

    @Override public boolean startLock() {
        String support = lockSupport();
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

    @Override public boolean lockHeld() { return !"none".equals(lockState()); }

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
        String lock = lockState();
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
        ReaderContext.put(event, "lockSupport", lockSupport());
        ReaderContext.put(event, "ok", ok);
        if (code != null) ReaderContext.put(event, "code", code);
        ctx.send(event);
    }

    /** Events go to a /scan document of the configured origin only (review-a10 L11). */
    private boolean eventsOpen() { return ctx.config != null && ctx.page.openFor(ctx.config.origin()); }

    // Store

    private SharedPreferences prefs() { return ctx.activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @Override public Identity identity() {
        SharedPreferences p = prefs();
        String deviceId = p.getString("deviceId", null);
        String orgId = p.getString("orgId", null);
        String type = p.getString("type", null);
        if (deviceId == null || orgId == null || type == null) return null;
        return new Identity(deviceId, orgId, type, p.getLong("configEpoch", 0), p.getString("origin", null));
    }

    @Override public void saveIdentity(Identity identity) {
        prefs().edit().putString("deviceId", identity.deviceId()).putString("orgId", identity.orgId())
            .putString("type", identity.type()).putLong("configEpoch", identity.configEpoch())
            .putString("origin", identity.origin()).commit();
    }

    @Override public void clearIdentity() { prefs().edit().remove("deviceId").remove("orgId").remove("type").remove("configEpoch").remove("origin").commit(); }
    @Override public String wipeOwed() { return prefs().getString("wipeOwed", null); }
    @Override public void wipeOwed(String kind) {
        SharedPreferences.Editor edit = prefs().edit();
        if (kind == null) edit.remove("wipeOwed"); else edit.putString("wipeOwed", kind);
        edit.commit();
    }
    @Override public boolean lockMarker() { return prefs().getBoolean("lockMarker", false); }
    @Override public void lockMarker(boolean held) { prefs().edit().putBoolean("lockMarker", held).commit(); }

    // OS state

    /** {@code none | pinned | lockTask}, from the OS at call time (review-i8 M2). */
    String lockState() {
        ActivityManager manager = (ActivityManager) ctx.activity.getSystemService(Context.ACTIVITY_SERVICE);
        if (manager == null) return "none";
        return switch (manager.getLockTaskModeState()) {
            case ActivityManager.LOCK_TASK_MODE_LOCKED -> "lockTask";
            case ActivityManager.LOCK_TASK_MODE_PINNED -> "pinned";
            default -> "none";
        };
    }

    /** {@code auto}: device policy allows this app to lock itself. {@code manual}: screen pinning is on. Else {@code none}. */
    String lockSupport() {
        DevicePolicyManager policy = (DevicePolicyManager) ctx.activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        Integer pin;
        try { pin = Settings.System.getInt(ctx.activity.getContentResolver(), "lock_to_app_enabled"); }
        catch (Settings.SettingNotFoundException | RuntimeException missing) { pin = null; }
        return lockPolicy.support(policy != null && policy.isLockTaskPermitted(ctx.activity.getPackageName()), pin);
    }

    /** Staff pinned or unpinned: say so, never act on it. */
    private void checkLock() {
        String now = lockState();
        if (now.equals(lastLock)) return;
        lastLock = now;
        if (!eventsOpen() || !ctx.feature("deviceMode")) return;
        JSONObject event = ctx.message("lockChanged");
        ReaderContext.put(event, "lock", now);
        ReaderContext.put(event, "lockSupport", lockSupport());
        ctx.send(event);
    }

    private void refreshBars() {
        android.view.Window window = ctx.activity.getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller.profile().barsHidden()) {
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    /** The HOME alias exists for a managed, dedicated device only; everywhere else it stays disabled. */
    private void homeAlias(boolean enabled) {
        ComponentName alias = new ComponentName(ctx.activity, ctx.activity.getPackageName() + HOME_ALIAS);
        PackageManager packages = ctx.activity.getPackageManager();
        int want = enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        try {
            if (packages.getComponentEnabledSetting(alias) != want) packages.setComponentEnabledSetting(alias, want, PackageManager.DONT_KILL_APP);
        } catch (RuntimeException missing) { /* no alias in this build */ }
    }

    // Battery

    private void registerBattery() {
        if (battery != null) return;
        battery = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) { power(intent); }
        };
        Intent sticky = ctx.activity.registerReceiver(battery, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (sticky != null) power(sticky);
        registerThermal();
    }

    /** The page's heat states: none to moderate are nominal, severe slows the camera, critical and above stop it. */
    static String thermalName(int status) {
        if (status >= 4) return "off";
        if (status == 3) return "slow";
        return "nominal";
    }

    private void registerThermal() {
        if (thermalListener != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        PowerManager pm = (PowerManager) ctx.activity.getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        thermalListener = status -> sendPower(true);
        pm.addThermalStatusListener(thermalListener);
    }

    private void unregisterThermal() {
        if (thermalListener == null) return;
        PowerManager pm = (PowerManager) ctx.activity.getSystemService(Context.POWER_SERVICE);
        if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) pm.removeThermalStatusListener(thermalListener);
        thermalListener = null;
    }

    private void unregisterBattery() {
        unregisterThermal();
        if (battery == null) return;
        try { ctx.activity.unregisterReceiver(battery); } catch (IllegalArgumentException gone) { /* already */ }
        battery = null;
        lastPct = -1;
    }

    /** The battery's percent, or -1 when the reading is missing (the page then gets heat only). */
    static int batteryPct(int level, int scale) {
        if (level < 0 || scale <= 0) return -1;
        return Math.max(0, Math.min(100, Math.round(level * 100f / scale)));
    }

    private void power(Intent intent) {
        int level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        int pct = batteryPct(level, scale);
        if (pct < 0) return;
        int status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        // Kept even while the page's channel is closed: the first send after it opens reports it.
        lastPct = pct;
        lastCharging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
        long now = SystemClock.elapsedRealtime();
        if (now - lastPower < POWER_MS || !eventsOpen() || !ctx.feature("power")) return;
        lastPower = now;
        sendPower(false);
    }

    /** A heat change or a newly open channel goes out at once with the last battery reading, if any; below API 29 no heat is sent. */
    private void sendPower(boolean thermalChanged) {
        if (!eventsOpen() || !ctx.feature("power")) return;
        boolean heat = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        if (lastPct < 0 && !heat) return;
        JSONObject event = ctx.message("power");
        if (lastPct >= 0) {
            ReaderContext.put(event, "pct", lastPct);
            ReaderContext.put(event, "charging", lastCharging);
        }
        if (heat) {
            PowerManager pm = (PowerManager) ctx.activity.getSystemService(Context.POWER_SERVICE);
            if (pm != null) ReaderContext.put(event, "thermalState", thermalName(pm.getCurrentThermalStatus()));
        }
        ctx.send(event);
    }
}
