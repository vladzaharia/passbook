package im.plrs.passbook.reader;

import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.provider.Settings;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/** What the device mode reads from and writes to the OS (split from DeviceModeHandler). */
final class DeviceModeOs {
    private DeviceModeOs() {}

    /** {@code none | pinned | lockTask}, from the OS at call time (review-i8 M2). */
    static String lockState(ReaderContext ctx) {
        ActivityManager manager = (ActivityManager) ctx.activity.getSystemService(Context.ACTIVITY_SERVICE);
        if (manager == null) return "none";
        return switch (manager.getLockTaskModeState()) {
            case ActivityManager.LOCK_TASK_MODE_LOCKED -> "lockTask";
            case ActivityManager.LOCK_TASK_MODE_PINNED -> "pinned";
            default -> "none";
        };
    }

    /** {@code auto}: device policy allows this app to lock itself. {@code manual}: screen pinning is on. Else {@code none}. */
    static String lockSupport(ReaderContext ctx, LockPolicy lockPolicy) {
        DevicePolicyManager policy = (DevicePolicyManager) ctx.activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        Integer pin;
        try { pin = Settings.System.getInt(ctx.activity.getContentResolver(), "lock_to_app_enabled"); }
        catch (Settings.SettingNotFoundException | RuntimeException missing) { pin = null; }
        return lockPolicy.support(policy != null && policy.isLockTaskPermitted(ctx.activity.getPackageName()), pin);
    }

    static void refreshBars(ReaderContext ctx, boolean hidden) {
        android.view.Window window = ctx.activity.getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        if (hidden) {
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    /** The HOME alias exists for a managed, dedicated device only; everywhere else it stays disabled. */
    static void homeAlias(ReaderContext ctx, boolean enabled) {
        ComponentName alias = new ComponentName(ctx.activity, ctx.activity.getPackageName() + DeviceModeHandler.HOME_ALIAS);
        PackageManager packages = ctx.activity.getPackageManager();
        int want = enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        try {
            if (packages.getComponentEnabledSetting(alias) != want) packages.setComponentEnabledSetting(alias, want, PackageManager.DONT_KILL_APP);
        } catch (RuntimeException missing) { /* no alias in this build */ }
    }
}
