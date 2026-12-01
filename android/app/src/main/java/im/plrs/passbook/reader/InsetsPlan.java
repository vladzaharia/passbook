package im.plrs.passbook.reader;

/** Pure decisions for {@link InsetsHandler}. */
final class InsetsPlan {
    /** Minimum gap between insets events. */
    static final long WINDOW_MS = 50;

    private InsetsPlan() { }

    /** Padding {left, top, right, bottom} for a page that did not ask for the insets event: clear the bars and cutout, lift above the keyboard. */
    static int[] fallbackPadding(int left, int top, int right, int bottom, int ime) {
        return new int[] { Math.max(left, 0), Math.max(top, 0), Math.max(right, 0), Math.max(Math.max(bottom, 0), Math.max(ime, 0)) };
    }

    /** 0 to send now; otherwise how long to wait so that events stay at least {@link #WINDOW_MS} apart. */
    static long delayMs(long now, long lastSent) {
        if (lastSent < 0 || now - lastSent >= WINDOW_MS) return 0;
        return WINDOW_MS - (now - lastSent);
    }

    /** The screen stays on only while the reader is armed, in front, connected and not being configured. */
    static boolean keepAwake(boolean armed, boolean foreground, boolean ready, boolean configuring) {
        return armed && foreground && ready && !configuring;
    }

    /** A main-frame response that is not 2xx shows the Reload overlay. */
    static boolean httpErrorOverlay(int status) { return !(status >= 200 && status < 300); }
}
