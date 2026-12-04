package im.plrs.passbook.reader;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.function.LongSupplier;

/**
 * Chains the default uncaught-exception handler: records the exception class and our top frames to a one-line file,
 * then hands the exception to the previous handler so the process dies as it would have.
 */
final class UncaughtRecorder implements Thread.UncaughtExceptionHandler {
    private final File file;
    private final Thread.UncaughtExceptionHandler previous;
    private final LongSupplier clock;

    UncaughtRecorder(File file, Thread.UncaughtExceptionHandler previous, LongSupplier clock) {
        this.file = file; this.previous = previous; this.clock = clock;
    }

    @Override public void uncaughtException(Thread thread, Throwable error) {
        try {
            String line = clock.getAsLong() + "\t" + CrashReducer.throwable(error.getClass().getName(), error.getStackTrace());
            Files.write(file.toPath(), line.getBytes(StandardCharsets.UTF_8));
        } catch (IOException | RuntimeException ignored) {
            // Recording must not hide the crash.
        }
        if (previous != null) previous.uncaughtException(thread, error);
    }

    /** The recorded crash as a report, removing the file; null when there is none or it is damaged. */
    static CrashReport take(File file, String appVersion, String os) {
        try {
            if (!file.exists() || file.length() > 1024) return null;
            String[] parts = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8).split("\t", 2);
            long at = Long.parseLong(parts[0]);
            String detail = CrashReducer.code(parts.length > 1 ? parts[1] : "", CrashReducer.MAX_DETAIL);
            return new CrashReport("u" + at, "crash", at, appVersion, os, detail);
        } catch (IOException | RuntimeException damaged) {
            return null;
        } finally {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }
}
