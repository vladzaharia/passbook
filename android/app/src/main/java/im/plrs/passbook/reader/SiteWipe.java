package im.plrs.passbook.reader;

import java.util.function.Consumer;

/**
 * The verified site-data wipe (review-a10 M2): remove all cookies and wait for the callback, flush, delete web storage
 * after it, then check that the origin's cookie header is empty. Success only when that check passes; a callback that
 * never comes counts as a failure after {@link #TIMEOUT_MS}.
 */
final class SiteWipe {
    static final long TIMEOUT_MS = 5000;

    interface Jar {
        void removeAllCookies(Consumer<Boolean> done);
        void flush();
        void deleteStorage();
        /** {@code CookieManager.getCookie(origin)}. */
        String cookies();
    }

    private final Delayer delayer;

    SiteWipe(Delayer delayer) { this.delayer = delayer; }

    void run(Jar jar, Consumer<Boolean> done) {
        boolean[] over = {false};
        Runnable[] timer = {null};
        Consumer<Boolean> finish = ok -> {
            if (over[0]) return;
            over[0] = true;
            if (timer[0] != null) delayer.cancel(timer[0]);
            done.accept(ok);
        };
        timer[0] = () -> finish.accept(false);
        delayer.after(timer[0], TIMEOUT_MS);
        try {
            jar.removeAllCookies(any -> {
                if (over[0]) return;
                try {
                    jar.flush();
                    jar.deleteStorage();
                    String left = jar.cookies();
                    finish.accept(left == null || left.isEmpty());
                } catch (RuntimeException failed) { finish.accept(false); }
            });
        } catch (RuntimeException failed) { finish.accept(false); }
    }
}
