package im.plrs.passbook.reader;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.os.Build;
import android.util.Log;
import androidx.activity.ComponentActivity;
import androidx.annotation.RequiresApi;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Crash reports (feature crashReports). On start it reads the process exit history (API 30+) and the uncaught-exception
 * record, reduces both to codes, queues them on disk and sends them after each {@code ready} until the page acknowledges.
 */
final class DiagnosticsHandler implements BridgeHandler {
    private final ReaderContext ctx;
    private CrashQueue queue;

    DiagnosticsHandler(ReaderContext context) { ctx = context; }

    @Override public Set<String> ops() { return Set.of("crashReportsAck"); }
    @Override public List<String> features() { return List.of("crashReports"); }

    @Override public void onCreate(ComponentActivity activity) {
        File dir = activity.getFilesDir();
        queue = new CrashQueue(new File(dir, "crash-queue.json"));
        File record = new File(dir, "uncaught.rec");
        String version = CrashReducer.appVersion(BuildConfig.VERSION_NAME);
        String os = CrashReducer.os(Build.VERSION.SDK_INT);
        try {
            CrashReport last = UncaughtRecorder.take(record, version, os);
            if (last != null) queue.add(last);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) collectExits(activity, version, os, last == null ? -1 : last.at);
        } catch (RuntimeException failure) {
            Log.w("PassBook", "diagnostics.collect_failed");
        }
        UncaughtRecorder.install(record, System::currentTimeMillis);
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private void collectExits(ComponentActivity activity, String version, String os, long uncaughtAt) {
        ActivityManager manager = activity.getSystemService(ActivityManager.class);
        if (manager == null) return;
        List<ExitReasons.Exit> exits = new ArrayList<>();
        for (ApplicationExitInfo info : manager.getHistoricalProcessExitReasons(null, 0, 0)) exits.add(new ExitReasons.Exit() {
            @Override public int reason() { return info.getReason(); }
            @Override public long timestamp() { return info.getTimestamp(); }
            @Override public int importance() { return info.getImportance(); }
            @Override public int status() { return info.getStatus(); }
        });
        long[] seen = { queue.lastExit() };
        long since = queue.lastExit();
        for (CrashReport report : ExitReasons.reports(exits, since, version, os, seen, uncaughtAt)) queue.add(report);
        queue.seenExit(seen[0]);
    }

    @Override public void onHello() { ctx.handler.post(this::forward); }

    private void forward() {
        if (queue == null || !ctx.feature("crashReports") || !ctx.isReady()) return;
        List<CrashReport> pending = queue.pending();
        if (pending.isEmpty()) return;
        JSONArray array = new JSONArray();
        for (CrashReport report : pending) array.put(report.toJson());
        JSONObject event = ctx.message("crashReports");
        ReaderContext.put(event, "reports", array);
        ctx.send(event);
    }

    /** The ids of a valid ack (1 to 20 strings), or null. */
    static List<String> ackIds(JSONArray ids) {
        if (ids == null || ids.length() == 0 || ids.length() > CrashQueue.MAX) return null;
        List<String> out = new ArrayList<>();
        for (int i = 0; i < ids.length(); i++) {
            Object id = ids.opt(i);
            if (id instanceof String && !((String) id).isEmpty()) out.add((String) id);
        }
        return out.isEmpty() ? null : out;
    }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (queue == null) return;
        List<String> acknowledged = ackIds(message.optJSONArray("ids"));
        if (acknowledged == null) { Log.w("PassBook", "diagnostics.ack_refused"); return; }
        queue.ack(acknowledged);
    }
}
