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

    /** Reports for failure exits newer than {@code since}, oldest first; a {@code CRASH} within seconds of {@code uncaughtAt} (-1 for none) is skipped. {@code seen} gets the newest timestamp read. */
    static List<CrashReport> reports(List<? extends Exit> exits, long since, String appVersion, String os, long[] seen,
                                      long uncaughtAt) {
        List<CrashReport> out = new ArrayList<>();
        for (Exit exit : exits) {
            if (exit.timestamp() <= since) continue;
            if (exit.timestamp() > seen[0]) seen[0] = exit.timestamp();
            String kind = kind(exit.reason());
            if (kind == null) continue;
            // The uncaught record of the same Java crash carries the frames; this exit is its duplicate.
            if (exit.reason() == ApplicationExitInfo.REASON_CRASH && uncaughtAt >= 0
                && exit.timestamp() >= uncaughtAt - 1000 && exit.timestamp() <= uncaughtAt + 10000) continue;
            String detail = "exit:" + kind + " imp:" + exit.importance() + " status:" + exit.status();
            out.add(new CrashReport("x" + exit.timestamp(), kind, exit.timestamp(), appVersion, os, detail));
        }
        out.sort((a, b) -> Long.compare(a.at, b.at));
        return out;
    }
}
