package im.plrs.passbook.reader;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Which page may use the privileged bridge ops (readers, and later tag and camera work): a document on a trusted PassBook
 * origin ({@link TrustedOrigin}, never just the configured URL) that loaded under {@code /scan}. Mirrors iOS
 * {@code NavigationPolicy.trustsPage}. The path is recorded when the main-frame document starts loading, not read from
 * the live URL: {@code pushState} changes that, and the scanner is its own document, so script in another page of the
 * app cannot inherit the flag. The live main-frame URL is checked too, when each message arrives: {@code onPageStarted} may
 * fire before the old document is gone, and the live URL changes only on commit, so both must name the scanner.
 * Managed handover also checks the exact recorded and current holder paths.
 */
final class PageGate implements Consumer<String> {
    private final String devOrigin;
    private volatile boolean scan;
    private volatile String holderPath = "";
    private volatile String origin = "";
    private volatile String trustedOrigin = "";
    private volatile Supplier<String> live;

    PageGate(String devOrigin) { this.devOrigin = devOrigin; }

    /** {@code /scan} and {@code /scan/...}, not {@code /scanner} or {@code /scan.evil}. */
    static boolean isScanPath(String path) { return "/scan".equals(path) || (path != null && path.startsWith("/scan/")); }

    /** True for a trusted-origin URL whose path is the scanner's. */
    boolean scanPage(String url) {
        if (url == null) return false;
        try {
            URI uri = new URI(url);
            return TrustedOrigin.isTrusted(ReaderConfig.originOf(url), devOrigin) && isScanPath(uri.getPath());
        } catch (URISyntaxException malformed) { return false; }
    }

    private String trustedPath(String url) {
        if (url == null) return "";
        try {
            URI uri = new URI(url);
            String path = uri.getRawPath();
            return TrustedOrigin.isTrusted(ReaderConfig.originOf(url), devOrigin) && path != null ? path : "";
        } catch (URISyntaxException malformed) { return ""; }
    }

    /** The exact holder document must agree at navigation start and at capture and delivery. */
    boolean holderFor(String configuredOrigin, String passId) {
        if (passId == null || !passId.matches("[A-Za-z0-9_-]{1,64}")) return false;
        String path = holderPath;
        Supplier<String> source = live;
        return (path.equals("/account") || path.equals("/passes/" + passId))
            && trustedPage(configuredOrigin) && (source == null || path.equals(trustedPath(source.get())));
    }

    /** A main-frame document began loading. */
    void pageStarted(String url) {
        scan = scanPage(url);
        holderPath = trustedPath(url);
        origin = scan ? ReaderConfig.originOf(url) : "";
        String page = url == null ? "" : ReaderConfig.originOf(url);
        trustedOrigin = TrustedOrigin.isTrusted(page, devOrigin) ? page : "";
    }

    @Override public void accept(String url) { pageStarted(url); }

    /** The page is gone: nothing is allowed until the next document starts. */
    void reset() { scan = false; holderPath = ""; origin = ""; trustedOrigin = ""; }

    /** Where the live main-frame URL comes from (the WebView, on the UI thread); unset in tests that have none. */
    void live(Supplier<String> url) { live = url; }

    /** The current document may use the privileged ops: it started loading as the scanner, and the live URL still is. */
    boolean open() {
        if (!scan) return false;
        Supplier<String> source = live;
        return source == null || scanPage(source.get());
    }

    /** {@link #open()} and the recorded origin, and the live URL's, are the configured one: where events may go. */
    boolean openFor(String o) {
        if (!open() || o == null || o.isEmpty() || !o.equals(origin)) return false;
        Supplier<String> source = live;
        return source == null || o.equals(ReaderConfig.originOf(source.get()));
    }

    /** The current document is on a trusted PassBook origin, on any path (admin plumbing: chooser, dialogs, downloads, print, shell). */
    boolean trustedPage() { return !trustedOrigin.isEmpty(); }

    /**
     * {@link #trustedPage()} and the origin is the configured one, recorded at start and still live, as {@link #open()}
     * checks: while a trusted page is starting, the old, untrusted document is still the one that runs.
     */
    boolean trustedPage(String configuredOrigin) {
        if (configuredOrigin == null || !trustedPage() || !trustedOrigin.equals(configuredOrigin)) return false;
        Supplier<String> source = live;
        if (source == null) return true;
        String url = source.get();
        return url != null && configuredOrigin.equals(ReaderConfig.originOf(url));
    }
}
