package im.plrs.passbook.reader;

import org.json.JSONException;
import org.json.JSONObject;

/** One crash report in the contract's shape. Every field is a code; see {@link CrashReducer}. */
final class CrashReport {
    final String id;
    final String kind;
    final long at;
    final String appVersion;
    final String os;
    final String detail;

    CrashReport(String id, String kind, long at, String appVersion, String os, String detail) {
        this.id = id; this.kind = kind; this.at = at; this.appVersion = appVersion; this.os = os; this.detail = detail;
    }

    JSONObject toJson() {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "id", id); ReaderContext.put(json, "kind", kind); ReaderContext.put(json, "at", at);
        ReaderContext.put(json, "appVersion", appVersion); ReaderContext.put(json, "os", os);
        ReaderContext.put(json, "detail", detail);
        return json;
    }

    /** Null when the stored form is damaged; the caller drops it. */
    static CrashReport fromJson(JSONObject json) {
        try {
            return new CrashReport(json.getString("id"), json.getString("kind"), json.getLong("at"),
                json.getString("appVersion"), json.getString("os"), json.getString("detail"));
        } catch (JSONException damaged) {
            android.util.Log.w("PassBook", "diagnostics.report_damaged");
            return null;
        }
    }
}
