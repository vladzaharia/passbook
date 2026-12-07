package im.plrs.passbook.reader;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/** The {@code power} event: battery percent and charging, plus the heat state from API 29 (split from DeviceModeHandler). */
final class PowerReporter {
    private static final long POWER_MS = 60_000L;

    private final ReaderContext ctx;
    private final BooleanSupplier eventsOpen;
    private long lastPower = -POWER_MS;
    private BroadcastReceiver battery;
    private PowerManager.OnThermalStatusChangedListener thermalListener;
    private int lastPct = -1;
    private boolean lastCharging;

    PowerReporter(ReaderContext ctx, BooleanSupplier eventsOpen) { this.ctx = ctx; this.eventsOpen = eventsOpen; }


    void register() {
        if (battery != null) return;
        battery = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) { battery(intent); }
        };
        Intent sticky = ctx.activity.registerReceiver(battery, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (sticky != null) battery(sticky);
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
        thermalListener = status -> send(true);
        pm.addThermalStatusListener(thermalListener);
    }

    private void unregisterThermal() {
        if (thermalListener == null) return;
        PowerManager pm = (PowerManager) ctx.activity.getSystemService(Context.POWER_SERVICE);
        if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) pm.removeThermalStatusListener(thermalListener);
        thermalListener = null;
    }

    void unregister() {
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

    private void battery(Intent intent) {
        int level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        int pct = batteryPct(level, scale);
        if (pct < 0) return;
        int status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        // Kept even while the page's channel is closed: the first send after it opens reports it.
        lastPct = pct;
        lastCharging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
        long now = SystemClock.elapsedRealtime();
        if (now - lastPower < POWER_MS || !eventsOpen.getAsBoolean() || !ctx.feature("power")) return;
        lastPower = now;
        send(false);
    }

    /** A heat change or a newly open channel goes out at once with the last battery reading, if any; below API 29 no heat is sent. */
    void send(boolean thermalChanged) {
        if (!eventsOpen.getAsBoolean() || !ctx.feature("power")) return;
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
