package im.plrs.passbook.reader;

/**
 * The one trust check for the admin plumbing (file chooser, dialogs, downloads, print, shell ops): the page asking is
 * on the configured origin and that origin is a trusted one (production, or the debug build's dev origin).
 */
final class PageGate {
    private PageGate() {}

    static boolean trusted(String pageUrl, String configuredOrigin, String devOrigin) {
        if (pageUrl == null || configuredOrigin == null) return false;
        String origin = ReaderConfig.originOf(pageUrl);
        return !origin.isEmpty() && origin.equals(configuredOrigin) && TrustedOrigin.isTrusted(origin, devOrigin);
    }

    /** The foreground activity's current page. */
    static boolean trusted(ReaderContext ctx) {
        return ctx.foreground && ctx.web != null && ctx.config != null
            && trusted(ctx.web.view.getUrl(), ctx.config.origin(), BuildConfig.DEV_ORIGIN);
    }
}
