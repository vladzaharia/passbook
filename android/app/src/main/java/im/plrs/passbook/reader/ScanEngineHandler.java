package im.plrs.passbook.reader;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import java.util.List;

/**
 * Integrated vendor scan engines. Reads arrive through {@link BarcodeHandler}'s receiver (one registration for all
 * engines); this handler holds what is left: consuming the vendor's scan-trigger keys so they never reach the
 * WebView as typing, and Honeywell's claim of the scanner. It claims no op and advertises no feature.
 */
final class ScanEngineHandler implements BridgeHandler {
    private static final String HONEYWELL_SERVICE = "com.intermec.datacollectionservice";
    private static final String CLAIM = "com.honeywell.aidc.action.ACTION_CLAIM_SCANNER";
    private static final String RELEASE = "com.honeywell.aidc.action.ACTION_RELEASE_SCANNER";
    private final ReaderContext ctx;
    private final HardwareHandler hardware;
    private boolean claimed;
    /** Vendors in use, looked up at most every few seconds: key events are frequent and the lookup is not free. */
    private List<Hardware.Vendor> present = List.of();
    private long checkedAt = -10000;

    ScanEngineHandler(ReaderContext ctx, HardwareHandler hardware) { this.ctx = ctx; this.hardware = hardware; }

    @Override public void onResume() { claim(); }
    @Override public void onPause() { release(); }
    @Override public void onStop() { release(); }
    @Override public void onDestroy() { release(); }

    /** The vendor's own trigger keys only; nothing is synthesised and every other key passes untouched. */
    @Override public boolean onKeyEvent(KeyEvent event) {
        long now = SystemClock.elapsedRealtime();
        if (now - checkedAt > 5000) { present = hardware.vendorsPresent(); checkedAt = now; }
        return ScanEngines.consumesKey(present, event.getKeyCode());
    }

    /**
     * Honeywell sends nothing until an app claims the scanner and names the output action. Unverified: the extra
     * names are from the Data Collection Intent API as remembered. Needs {@code com.honeywell.decode.permission.DECODE}.
     */
    private void claim() {
        if (claimed || !ctx.foreground || hardware.vendorsPresent().stream().noneMatch(v -> v.name().equals("honeywell"))) return;
        Hardware.Vendor honeywell = Hardware.VENDORS.stream().filter(v -> v.name().equals("honeywell")).findFirst().orElseThrow();
        Bundle properties = new Bundle();
        properties.putBoolean("DPR_DATA_INTENT", true);
        properties.putString("DPR_DATA_INTENT_ACTION", honeywell.action());
        Intent request = new Intent(CLAIM).setPackage(HONEYWELL_SERVICE)
            .putExtra("com.honeywell.aidc.extra.EXTRA_SCANNER", "dcs.scanner.imager")
            .putExtra("com.honeywell.aidc.extra.EXTRA_PROFILE", "DEFAULT")
            .putExtra("com.honeywell.aidc.extra.EXTRA_PROPERTIES", properties);
        try { ctx.activity.sendBroadcast(request); claimed = true; }
        catch (SecurityException refused) { Log.w("PassBook", "scan.honeywell_claim_refused"); }
    }

    private void release() {
        if (!claimed) return;
        claimed = false;
        try {
            ctx.activity.sendBroadcast(new Intent(RELEASE).setPackage(HONEYWELL_SERVICE));
        } catch (SecurityException refused) { Log.w("PassBook", "scan.honeywell_release_refused"); }
    }
}
