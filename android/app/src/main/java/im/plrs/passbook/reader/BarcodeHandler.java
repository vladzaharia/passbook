package im.plrs.passbook.reader;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

/** Hardware barcode input: the configured intent action and vendor scan services. */
final class BarcodeHandler implements BridgeHandler {
    private static final String DATAWEDGE_PROFILE = "PassBook Scanner";
    private static final String DATAWEDGE_COMMAND = "PASSBOOK_PROFILE";
    private static final int DATAWEDGE_PROFILE_VERSION = 2;
    private final ReaderContext ctx;
    private final ScanHandler scan;
    private final HardwareHandler hardware;
    private final RateLimit broadcastLimit = new RateLimit(4, 1000);
    private boolean registered;
    private final BroadcastReceiver barcodeReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            // Any app can send these (the vendor service is another app, so the receiver must be exported). They only
            // ever become a bounded, rate-limited barcode read, as if typed; registered only while resumed.
            if (!ctx.foreground || intent.getAction() == null) return;
            if (!broadcastLimit.allow(SystemClock.elapsedRealtime())) {
                Log.w("PassBook", "scan.broadcast_rate_limited");
                return;
            }
            String sender = Build.VERSION.SDK_INT >= 34 ? getSentFromPackage() : null;
            try {
                if (intent.getAction().equals(ctx.config.barcodeAction())) {
                    if (!senderAllowed(sender, Hardware.vendorPackages())) return;
                    barcode(intent.getStringExtra(ctx.config.barcodeExtra()));
                    return;
                }
                for (Hardware.Vendor vendor : hardware.vendorsPresent()) {
                    if (!vendor.action().equals(intent.getAction())) continue;
                    if (!senderAllowed(sender, vendor.packages())) continue;
                    engineRead(vendor, intent);
                }
            } catch (RuntimeException malformed) {
                ctx.notice("Invalid barcode. Scan it again.");
            }
        }
    };
    /** API 34 names the sender: a listed package or a system app may send; see {@link BroadcastSenderPolicy}. */
    private boolean senderAllowed(String sender, List<String> packages) {
        boolean ok = BroadcastSenderPolicy.allows(Build.VERSION.SDK_INT, sender, packages, this::isSystemApp);
        if (!ok) Log.w("PassBook", "scan.broadcast_sender_refused");
        return ok;
    }

    private boolean isSystemApp(String pkg) {
        try {
            int flags = ctx.activity.getPackageManager().getApplicationInfo(pkg, 0).flags;
            return (flags & (android.content.pm.ApplicationInfo.FLAG_SYSTEM | android.content.pm.ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0;
        } catch (android.content.pm.PackageManager.NameNotFoundException unknown) { return false; }
    }

    private final BroadcastReceiver dataWedgeResult = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (!DATAWEDGE_COMMAND.equals(intent.getStringExtra("COMMAND_IDENTIFIER"))) return;
            // API 34 names the sending package; a different one is not DataWedge answering.
            if (Build.VERSION.SDK_INT >= 34 && getSentFromPackage() != null
                && !Hardware.VENDORS.get(0).packages().contains(getSentFromPackage())) return;
            if ("SUCCESS".equals(intent.getStringExtra("RESULT"))) {
                ctx.activity.getSharedPreferences("datawedge", Context.MODE_PRIVATE).edit()
                    .putInt("profileVersion", DATAWEDGE_PROFILE_VERSION).apply();
                return;
            }
            Bundle info = intent.getBundleExtra("RESULT_INFO");
            Log.w("PassBook", "scan.datawedge_config_failed code=" + (info == null ? "unknown" : info.getString("RESULT_CODE")));
            ctx.notice("Zebra scanner setup failed. Use keyboard output.");
        }
    };

    BarcodeHandler(ReaderContext ctx, ScanHandler scan, HardwareHandler hardware) {
        this.ctx = ctx; this.scan = scan; this.hardware = hardware;
    }

    @Override public void onResume() { register(); }
    @Override public void onPause() { unregister(); }

    /** A vendor engine's broadcast: only the extras the vendor table names are read, as plain strings, bytes or chars. */
    private void engineRead(Hardware.Vendor vendor, Intent intent) {
        Bundle extras = intent.getExtras();
        Map<String, Object> wanted = new HashMap<>();
        if (extras != null) {
            for (String key : new String[] {vendor.extra(), vendor.typeExtra(), vendor.bytesExtra()}) {
                if (key != null && extras.containsKey(key)) wanted.put(key, extras.get(key));
            }
        }
        ScanEngines.Read read = ScanEngines.parse(vendor, wanted);
        if (read == null) { ctx.notice("Invalid barcode. Scan it again."); return; }
        Log.i("PassBook", "scan.engine_read engine=" + read.engine() + " symbology=" + read.symbology());
        barcode(read.value());
    }

    void barcode(String value) {
        if (!Hardware.validBarcode(value)) {
            ctx.notice("Invalid barcode. Scan it again."); return;
        }
        JSONObject event = ctx.message("scan");
        ReaderContext.put(event, "source", "barcode"); ReaderContext.put(event, "value", value);
        scan.deliver(event, ReaderContext.fingerprint(value.getBytes(StandardCharsets.UTF_8)));
    }

    void register() {
        List<Hardware.Vendor> vendors = hardware.vendorsPresent();
        if (registered || !ctx.foreground || (ctx.config.barcodeAction().isEmpty() && vendors.isEmpty())) return;
        Hardware.Registration registration = Hardware.registration(ctx.config.barcodeAction(), vendors);
        IntentFilter filter = new IntentFilter();
        for (String action : registration.actions()) filter.addAction(action);
        for (String category : registration.categories()) filter.addCategory(category);
        if (vendors.stream().anyMatch(vendor -> vendor.name().equals("zebra"))) configureDataWedge();
        ContextCompat.registerReceiver(ctx.activity, barcodeReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        IntentFilter result = new IntentFilter("com.symbol.datawedge.api.RESULT_ACTION");
        result.addCategory(Intent.CATEGORY_DEFAULT);
        ContextCompat.registerReceiver(ctx.activity, dataWedgeResult, result, ContextCompat.RECEIVER_EXPORTED);
        registered = true;
    }

    void unregister() {
        if (registered) {
            ctx.activity.unregisterReceiver(barcodeReceiver); ctx.activity.unregisterReceiver(dataWedgeResult);
            registered = false;
        }
    }

    /**
     * Creates this app's own DataWedge profile once (version 2 updates v1): barcode input and broadcast intent
     * output, with keystroke output off so one scan is not delivered twice. The result is requested; the flag is
     * stored only on success, so a failure retries on the next resume.
     */
    private void configureDataWedge() {
        SharedPreferences prefs = ctx.activity.getSharedPreferences("datawedge", Context.MODE_PRIVATE);
        int done = prefs.getInt("profileVersion", 0);
        if (done >= DATAWEDGE_PROFILE_VERSION) return;
        Hardware.Vendor zebra = Hardware.VENDORS.get(0);
        Bundle barcodeParams = new Bundle();
        barcodeParams.putString("scanner_input_enabled", "true");
        Bundle intentParams = new Bundle();
        intentParams.putString("intent_output_enabled", "true"); intentParams.putString("intent_action", zebra.action());
        intentParams.putString("intent_delivery", "2");
        // The intent path is the one in use, so DataWedge must not also type the scan into the focused field.
        Bundle keystrokeParams = new Bundle();
        keystrokeParams.putString("keystroke_output_enabled", "false");
        ArrayList<Bundle> plugins = new ArrayList<>();
        String[] names = {"BARCODE", "INTENT", "KEYSTROKE"};
        Bundle[] params = {barcodeParams, intentParams, keystrokeParams};
        for (int i = 0; i < names.length; i++) {
            Bundle plugin = new Bundle();
            plugin.putString("PLUGIN_NAME", names[i]); plugin.putBundle("PARAM_LIST", params[i]); plugins.add(plugin);
        }
        Bundle app = new Bundle();
        app.putString("PACKAGE_NAME", ctx.activity.getPackageName()); app.putStringArray("ACTIVITY_LIST", new String[] {"*"});
        Bundle main = new Bundle();
        main.putString("PROFILE_NAME", DATAWEDGE_PROFILE); main.putString("PROFILE_ENABLED", "true");
        main.putString("CONFIG_MODE", done == 0 ? "CREATE_IF_NOT_EXIST" : "UPDATE");
        main.putParcelableArrayList("PLUGIN_CONFIG", plugins); main.putParcelableArray("APP_LIST", new Bundle[] {app});
        Intent request = new Intent("com.symbol.datawedge.api.ACTION").setPackage(zebra.packages().get(0));
        request.putExtra("com.symbol.datawedge.api.SET_CONFIG", main);
        request.putExtra("SEND_RESULT", "LAST_RESULT"); request.putExtra("COMMAND_IDENTIFIER", DATAWEDGE_COMMAND);
        ctx.activity.sendBroadcast(request);
    }
}
