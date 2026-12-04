package im.plrs.passbook.reader;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Bounded on-disk queue of reports not yet acknowledged, plus the newest exit timestamp already queued so an exit is
 * never reported twice, even after its report was acknowledged. One file, rewritten whole through a temp file.
 */
final class CrashQueue {
    static final int MAX = 20;
    private final File file;
    private final List<CrashReport> reports = new ArrayList<>();
    private long lastExit;

    CrashQueue(File file) {
        this.file = file;
        load();
    }

    synchronized long lastExit() { return lastExit; }

    synchronized List<CrashReport> pending() { return List.copyOf(reports); }

    /** Adds a report. A repeated id is ignored; past {@link #MAX} the oldest is dropped. */
    synchronized boolean add(CrashReport report) {
        for (CrashReport known : reports) if (known.id.equals(report.id)) return false;
        reports.add(report);
        while (reports.size() > MAX) reports.remove(0);
        save();
        return true;
    }

    synchronized void seenExit(long timestamp) {
        if (timestamp > lastExit) { lastExit = timestamp; save(); }
    }

    synchronized void ack(List<String> ids) {
        if (reports.removeIf(report -> ids.contains(report.id))) save();
    }

    private void load() {
        if (!file.exists()) return;
        try {
            JSONObject state = new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            lastExit = state.optLong("lastExit", 0);
            JSONArray stored = state.optJSONArray("reports");
            for (int i = 0; stored != null && i < stored.length() && reports.size() < MAX; i++) {
                JSONObject item = stored.optJSONObject(i);
                CrashReport report = item == null ? null : CrashReport.fromJson(item);
                if (report != null) reports.add(report);
            }
        } catch (IOException | JSONException | RuntimeException damaged) {
            android.util.Log.w("PassBook", "diagnostics.queue_damaged");
            reports.clear();
        }
    }

    private void save() {
        try {
            JSONArray array = new JSONArray();
            for (CrashReport report : reports) array.put(report.toJson());
            JSONObject state = new JSONObject().put("lastExit", lastExit).put("reports", array);
            File temp = new File(file.getPath() + ".tmp");
            Files.write(temp.toPath(), state.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException | JSONException failure) {
            // Diagnostics must never take the app down; the report is lost with the file.
            android.util.Log.w("PassBook", "diagnostics.queue_write_failed");
        }
    }
}
