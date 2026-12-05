package im.plrs.passbook.reader;

import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.SharedPreferences;
import im.plrs.passbook.reader.DeviceModePolicy.Profile;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.json.JSONObject;

/** {@code lockTask} (feature lockTask) for a dedicated staff device. The decisions are in {@link LockTaskPolicy}. */
final class LockTaskHandler implements BridgeHandler {
    static final String FEATURE = "lockTask";
    private static final String PREFS = "locktask";

    private final ReaderContext ctx;
    private final Supplier<Profile> profile;
    private final Runnable changed;
    private final LockTaskPolicy policy;
    private final BooleanSupplier wipeOwed;
    private boolean advertised;

    /**
     * @param changed asked after the OS lock may have changed, so the page hears {@code lockChanged}
     * @param wipeOwed a verified wipe is still owed: nothing locks the device then
     */
    LockTaskHandler(ReaderContext ctx, Supplier<Profile> profile, Runnable changed, BooleanSupplier wipeOwed) {
        this.ctx = ctx; this.profile = profile; this.changed = changed; this.wipeOwed = wipeOwed;
        this.policy = new LockTaskPolicy(new AndroidOs(), new PrefsStore());
    }

    /** For tests: the same wiring over a policy with a fake OS. */
    LockTaskHandler(ReaderContext ctx, Supplier<Profile> profile, Runnable changed, BooleanSupplier wipeOwed, LockTaskPolicy policy) {
        this.ctx = ctx; this.profile = profile; this.changed = changed; this.wipeOwed = wipeOwed; this.policy = policy;
    }

    LockTaskPolicy policy() { return policy; }

    @Override public Set<String> ops() { return Set.of(FEATURE); }

    @Override public List<String> features() {
        advertised = policy.canLock(profile.get());
        return advertised ? List.of(FEATURE) : List.of();
    }

    /** Lock-task permission or the profile changed since the last advertisement: send {@code capabilities} again. */
    void readvertise() { if (policy.canLock(profile.get()) != advertised) ctx.report.run(); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        String id = message.optString("id", "");
        if (!ShellPolicy.validId(id) || !(message.opt("on") instanceof Boolean)) return;
        boolean on = message.optBoolean("on");
        boolean trusted = ctx.trustedPage();
        String code = on ? policy.lock(trusted, profile.get()) : policy.unlock(trusted, profile.get());
        JSONObject out = ctx.message(FEATURE);
        ReaderContext.put(out, "id", id);
        ReaderContext.put(out, "on", on);
        ReaderContext.put(out, "ok", code == null);
        if (code != null) ReaderContext.put(out, "code", code);
        reply.send(out);
        // The OS applies the lock a moment later; tell the page what it ended up as.
        ctx.handler.postDelayed(changed, 500);
    }

    @Override public void onResume() {
        policy.reconcile();
        readvertise();
        recheck();
    }

    /** Locks if a managed dedicated staff device is not locked; also after an earlier lock's stop finished. */
    void recheck() {
        if (!wipeOwed.getAsBoolean() && policy.autoLock(profile.get())) ctx.handler.postDelayed(changed, 500);
    }

    /** A device-mode read confirmed the type: a managed dedicated staff device locks itself. */
    void typeConfirmed() {
        if (!wipeOwed.getAsBoolean() && policy.typeConfirmed(profile.get())) ctx.handler.postDelayed(changed, 500);
    }

    private final class AndroidOs implements LockTaskPolicy.Os {
        private DevicePolicyManager policyManager() {
            return (DevicePolicyManager) ctx.activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        }
        @Override public boolean permitted() {
            DevicePolicyManager manager = policyManager();
            return manager != null && manager.isLockTaskPermitted(ctx.activity.getPackageName());
        }
        @Override public boolean dedicated() { return ManagedConfig.dedicated(ctx.activity); }
        @Override public boolean start() {
            try { ctx.activity.startLockTask(); return true; }
            catch (RuntimeException refused) { return false; }
        }
        @Override public void stop() {
            try { ctx.activity.stopLockTask(); }
            catch (RuntimeException none) { /* not locked */ }
        }
        @Override public boolean lockTaskHeld() {
            ActivityManager manager = (ActivityManager) ctx.activity.getSystemService(Context.ACTIVITY_SERVICE);
            return manager != null && manager.getLockTaskModeState() == ActivityManager.LOCK_TASK_MODE_LOCKED;
        }
    }

    private final class PrefsStore implements LockTaskPolicy.Store {
        private SharedPreferences prefs() { return ctx.activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
        @Override public boolean owned() { return prefs().getBoolean("owned", false); }
        @SuppressWarnings("ApplySharedPref") // Must survive a kill right after a change.
        @Override public void owned(boolean owned) { prefs().edit().putBoolean("owned", owned).commit(); }
    }
}
