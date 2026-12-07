package im.plrs.passbook.reader;

import android.provider.Settings;
import android.view.Choreographer;
import android.view.Window;
import android.view.WindowManager;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/**
 * {@code brightness} (feature brightness): the page owns the backlight on customer, monitor and kiosk. Rules 1 to 9 of
 * {@code native-device-policy.ts}. Only the window's {@code screenBrightness} changes, never {@code Settings.System}, so
 * a crash reverts it with the window. Nothing is persisted: the original is the system level, reached by
 * {@code BRIGHTNESS_OVERRIDE_NONE}.
 *
 * Levels are in the page's scale; each write maps them through {@code max(0.05, level ** 2.2)}. A change steps at most
 * 30 times a second, linearly in page scale, and the latest op wins: it cancels the ramp and starts from where it is.
 * {@code level: null} ramps toward the system level read from {@code Settings.System.SCREEN_BRIGHTNESS} (page scale
 * through the inverse curve), then sets NONE; with no override it answers ok and does nothing. The only refusal this
 * handler sends is {@code UNSUPPORTED} (a bad op); a page that is not {@code /scan} gets no reply at all; {@code NOT_PERMITTED} is the
 * router gate's, and the profile is read again on every op and every tick.
 */
final class BrightnessHandler implements BridgeHandler {
    static final String FEATURE = "brightness";
    static final float MIN = 0.05f;
    static final double CURVE = 2.2;
    static final int MAX_RAMP_MS = 5000;
    /** 30 steps a second at most. */
    static final long STEP_MS = 34;
    static final float NONE = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
    private static final Set<String> KEYS = Set.of("version", "op", "id", "level", "rampMs");

    /** What the OS does; a fake in tests. */
    interface Platform {
        /** Sets the window's {@code screenBrightness} (a copy of its params), or {@link #NONE}. */
        void window(float value);
        /** The system level in window scale, or a negative number when it cannot be read. */
        float system();
        /** Animations are off (animator duration scale 0): apply at once. */
        boolean animationsOff();
        long now();
        /** Runs {@code next} on the next frame, replacing any pending request. */
        void frame(Runnable next);
        void cancelFrame();
    }

    /** A valid op. {@code level} null means leave the backlight to the system. */
    record Request(Float level, int rampMs) {}

    private final ReaderContext ctx;
    private final Platform platform;
    private final BooleanSupplier allowed, pageOpen, foreground;
    private final String devOrigin;

    /** The last level the page asked for, kept to reapply after a pause; null when none. */
    private Request requested;
    private boolean overriding, running, releasing;
    private float current, from, to;
    private long startedAt, lastWrite = -1;
    private int duration;

    BrightnessHandler(ReaderContext ctx, BooleanSupplier allowed) {
        this(ctx, new AndroidPlatform(ctx), allowed, ctx.page::open, () -> ctx.foreground, BuildConfig.DEV_ORIGIN);
    }

    BrightnessHandler(ReaderContext ctx, Platform platform, BooleanSupplier allowed, BooleanSupplier pageOpen,
                      BooleanSupplier foreground, String devOrigin) {
        this.ctx = ctx; this.platform = platform; this.allowed = allowed; this.pageOpen = pageOpen;
        this.foreground = foreground; this.devOrigin = devOrigin;
        ctx.profileApplied = this::profileApplied;
    }

    @Override public Set<String> ops() { return Set.of("brightness"); }

    @Override public List<String> features() {
        return allowed.getAsBoolean() && ctx.config != null && TrustedOrigin.isTrusted(ctx.config.origin(), devOrigin) ? List.of(FEATURE) : List.of();
    }

    // Pure helpers

    /** The window value for a page level: the perceptual curve, never below the floor (0.05 ** 2.2 would switch the panel off). */
    static float windowLevel(float level) { return Math.max(MIN, (float) Math.pow(level, CURVE)); }

    /** The system level in window scale, or -1 for a reading wider than 0-255 (1023, 4095): no ramp, it applies at once. */
    static float systemLevel(int raw) { return raw > 255 ? -1f : Math.max(0f, raw / 255f); }

    /** The page level that maps to a window value. */
    static float pageLevel(float window) { return Math.min(1f, Math.max(MIN, (float) Math.pow(window, 1 / CURVE))); }

    /** The request, or null when the op is not acceptable: a non-number, NaN, a non-integer {@code rampMs} or an unknown key. */
    static Request parse(JSONObject message) {
        for (Iterator<String> keys = message.keys(); keys.hasNext();) if (!KEYS.contains(keys.next())) return null;
        if (!message.has("level")) return null;
        Object level = message.opt("level");
        Float value = null;
        if (level != JSONObject.NULL) {
            if (!(level instanceof Number number)) return null;
            double raw = number.doubleValue();
            if (Double.isNaN(raw) || Double.isInfinite(raw)) return null;
            value = (float) Math.min(1.0, Math.max(MIN, raw));
        }
        int ramp = 0;
        if (message.has("rampMs")) {
            if (!(message.opt("rampMs") instanceof Number number)) return null;
            double raw = number.doubleValue();
            if (Double.isNaN(raw) || Double.isInfinite(raw) || raw != Math.rint(raw)) return null;
            ramp = (int) Math.min(MAX_RAMP_MS, Math.max(0, raw));
        }
        return new Request(value, ramp);
    }

    // Op

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        String id = message.optString("id", "");
        if (!ShellPolicy.validId(id)) return;
        if (!pageOpen.getAsBoolean()) return;
        Request request = parse(message);
        if (request == null) { result(reply, id, "UNSUPPORTED"); return; }
        if (!allowed.getAsBoolean()) { restoreBrightness(); requested = null; return; }
        if (!foreground.getAsBoolean()) {
            requested = request.level() == null ? null : request;
            result(reply, id, null);
            return;
        }
        apply(request);
        result(reply, id, null);
    }

    private void result(BridgeEmitter reply, String id, String code) {
        JSONObject out = ctx.message("shellResult");
        ReaderContext.put(out, "id", id);
        ReaderContext.put(out, "ok", code == null);
        if (code != null) ReaderContext.put(out, "code", code);
        reply.send(out);
    }

    private void apply(Request request) {
        platform.cancelFrame();
        running = false;
        if (request.level() == null) {
            requested = null;
            if (!overriding) return;
            float system = platform.system();
            int ramp = platform.animationsOff() ? 0 : request.rampMs();
            if (system < 0 || ramp == 0) { release(); return; }
            begin(current, pageLevel(system), ramp, true);
            return;
        }
        requested = request;
        float target = request.level();
        float system = overriding ? -1 : platform.system();
        float start = overriding ? current : (system >= 0 ? pageLevel(system) : target);
        begin(start, target, platform.animationsOff() ? 0 : request.rampMs(), false);
    }

    private void begin(float start, float target, int ms, boolean release) {
        from = start; to = target; duration = ms; releasing = release;
        startedAt = platform.now();
        running = true;
        platform.frame(this::tick);
    }

    private void tick() {
        if (!running) return;
        if (!allowed.getAsBoolean() || !pageOpen.getAsBoolean()) { requested = null; restoreBrightness(); return; }
        long now = platform.now();
        if (lastWrite >= 0 && now - lastWrite < STEP_MS) { platform.frame(this::tick); return; }
        double t = duration <= 0 ? 1 : Math.min(1.0, (now - startedAt) / (double) duration);
        current = (float) (from + (to - from) * t);
        overriding = true;
        platform.window(windowLevel(current));
        lastWrite = now;
        if (t < 1) { platform.frame(this::tick); return; }
        running = false;
        if (releasing) release();
    }

    private void release() {
        platform.cancelFrame();
        platform.window(NONE);
        overriding = false; running = false; releasing = false; lastWrite = -1;
    }

    /** The teardown step of the same name: cancel any ramp and give the backlight back. */
    void restoreBrightness() {
        platform.cancelFrame();
        running = false;
        if (overriding) release();
    }

    /** A profile was applied: one that does not own the backlight takes it back (an op that lands during a release). */
    private void profileApplied() {
        if (allowed.getAsBoolean()) return;
        requested = null;
        restoreBrightness();
    }

    // Lifecycle

    @Override public void onReset() { requested = null; restoreBrightness(); }
    @Override public void onRendererGone(boolean crashed) { requested = null; restoreBrightness(); }
    @Override public void onDestroy() { requested = null; restoreBrightness(); }

    /** The backlight goes back to the system while the app is not in front; the request waits for {@link #onResume}. */
    @Override public void onPause() {
        platform.cancelFrame();
        running = false;
        if (overriding) release();
    }

    @Override public void onPageStarted() { requested = null; restoreBrightness(); }

    @Override public void onResume() {
        Request held = requested;
        if (held == null || !allowed.getAsBoolean() || !pageOpen.getAsBoolean()) return;
        apply(new Request(held.level(), 0));
    }

    private static final class AndroidPlatform implements Platform {
        private final ReaderContext ctx;
        private Runnable pending;
        private final Choreographer.FrameCallback callback = time -> { Runnable next = this.pending; this.pending = null; if (next != null) next.run(); };

        AndroidPlatform(ReaderContext ctx) { this.ctx = ctx; }

        @Override public void window(float value) {
            Window window = ctx.activity.getWindow();
            WindowManager.LayoutParams params = new WindowManager.LayoutParams();
            params.copyFrom(window.getAttributes());
            params.screenBrightness = value;
            window.setAttributes(params);
        }

        @Override public float system() {
            try {
                android.content.ContentResolver resolver = ctx.activity.getContentResolver();
                if (Settings.System.getInt(resolver, Settings.System.SCREEN_BRIGHTNESS_MODE, 0) == Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC) return -1f;
                return systemLevel(Settings.System.getInt(resolver, Settings.System.SCREEN_BRIGHTNESS));
            }
            catch (Settings.SettingNotFoundException | RuntimeException unreadable) { return -1f; }
        }

        @Override public boolean animationsOff() {
            return Settings.Global.getFloat(ctx.activity.getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f;
        }

        @Override public long now() { return android.os.SystemClock.uptimeMillis(); }

        @Override public void frame(Runnable next) {
            pending = next;
            Choreographer.getInstance().removeFrameCallback(callback);
            Choreographer.getInstance().postFrameCallback(callback);
        }

        @Override public void cancelFrame() {
            pending = null;
            Choreographer.getInstance().removeFrameCallback(callback);
        }
    }
}
