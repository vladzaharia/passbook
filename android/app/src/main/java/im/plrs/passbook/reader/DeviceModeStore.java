package im.plrs.passbook.reader;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import im.plrs.passbook.reader.DeviceModeRead.Identity;

/** The stored device identity, owed wipe and lock marker (split from DeviceModeHandler). */
@SuppressLint("ApplySharedPref") // The lock marker and identity must survive a kill right after a change: commit, not apply.
final class DeviceModeStore implements DeviceModeController.Store {
    private static final String PREFS = "devicemode";

    private final ReaderContext ctx;

    DeviceModeStore(ReaderContext ctx) { this.ctx = ctx; }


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
}
