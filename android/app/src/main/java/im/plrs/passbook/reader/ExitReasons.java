package im.plrs.passbook.reader;

import android.app.ApplicationExitInfo;
import java.util.ArrayList;
import java.util.List;

/** Maps process exit records to reports. The platform's {@code ApplicationExitInfo} sits behind {@link Exit}. */
final class ExitReasons {
    /** What is read from one {@code ApplicationExitInfo}. */
    interface Exit {
        int reason();
        long timestamp();
        int importance();
        int status();
    }

    private ExitReasons() { }

    /** The report kind for an exit reason, or null for exits that are not failures (user, update, low-importance kills). */
    static String kind(int reason) {
        switch (reason) {
            case ApplicationExitInfo.REASON_CRASH:
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE: return "crash";
            case ApplicationExitInfo.REASON_CRASH_NATIVE: return "native";
            case ApplicationExitInfo.REASON_ANR: return "anr";
            case ApplicationExitInfo.REASON_LOW_MEMORY: return "oom";
            default: return null;
        }
    }

    /** Reports for failure exits newer than {@code since}, oldest first. {@code seen} gets the newest timestamp read. */
    static List<CrashReport> reports(List<? extends Exit> exits, long since, String appVersion, String os, long[] seen) {
        List<CrashReport> out = new ArrayList<>();
        for (Exit exit : exits) {
            if (exit.timestamp() <= since) continue;
            if (exit.timestamp() > seen[0]) seen[0] = exit.timestamp();
            String kind = kind(exit.reason());
            if (kind == null) continue;
            String detail = "exit:" + kind + " imp:" + exit.importance() + " status:" + exit.status();
            out.add(new CrashReport("x" + exit.timestamp(), kind, exit.timestamp(), appVersion, os, detail));
        }
        out.sort((a, b) -> Long.compare(a.at, b.at));
        return out;
    }
}
