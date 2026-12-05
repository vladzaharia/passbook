package im.plrs.passbook.reader;

/**
 * Waits for the blank document to commit before a wipe (review-a10 M2, iOS N3/N7). Each wait owns a token, so a stale
 * timeout never fires a later wait; a new wait finishes the earlier one first, so no continuation is dropped.
 */
final class BlankWaiter {
    static final long TIMEOUT_MS = 2000;

    private final Delayer delayer;
    private Runnable pending;
    private Runnable timeout;
    private int token;

    BlankWaiter(Delayer delayer) { this.delayer = delayer; }

    /** {@code then} runs once, on {@link #blankFinished} or after the timeout. */
    void arm(Runnable then) {
        finish();
        int mine = ++token;
        pending = then;
        timeout = () -> { if (token == mine) finish(); };
        delayer.after(timeout, TIMEOUT_MS);
    }

    /** onPageFinished("about:blank"). */
    void blankFinished() { finish(); }

    private void finish() {
        Runnable then = pending;
        Runnable timer = timeout;
        pending = null; timeout = null;
        if (timer != null) delayer.cancel(timer);
        if (then != null) then.run();
    }
}
