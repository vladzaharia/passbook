package im.plrs.passbook.reader.protocol;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;

/** Waits for a reader's IO and monitor threads to leave their USB transfers before the connection is closed. Pure. */
public final class ReaderShutdown {
    private ReaderShutdown() {}

    /** A write may sit in bulkTransfer for the transfer timeout, then the monitor finishes one poll. */
    public static long boundMs(long transferMs, long monitorMs) { return Math.max(transferMs, monitorMs) + monitorMs; }

    /**
     * Stops {@code io} and {@code monitor} and waits for both, {@code totalMs} at most in all. True when both are gone;
     * false when a transfer outlived the wait, and the caller closes anyway.
     */
    public static boolean awaitIdle(ExecutorService io, Thread monitor, long totalMs) {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(totalMs);
        if (io != null) io.shutdownNow();
        if (monitor != null) monitor.interrupt();
        boolean idle = true;
        try {
            if (io != null) idle = io.awaitTermination(left(end), TimeUnit.NANOSECONDS);
            if (monitor != null && monitor != Thread.currentThread()) {
                long ms = TimeUnit.NANOSECONDS.toMillis(left(end));
                if (ms > 0) monitor.join(ms);
                idle &= !monitor.isAlive();
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        }
        return idle;
    }

    private static long left(long end) { return Math.max(0, end - System.nanoTime()); }
}
