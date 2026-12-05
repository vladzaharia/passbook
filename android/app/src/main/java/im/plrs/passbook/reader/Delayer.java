package im.plrs.passbook.reader;

/** A delayed task seam, so waits with timeouts are unit-tested without a looper. */
interface Delayer {
    void after(Runnable task, long delayMs);
    void cancel(Runnable task);
}
