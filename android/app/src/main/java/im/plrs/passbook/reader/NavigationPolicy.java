package im.plrs.passbook.reader;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Where a main-frame navigation or popup goes. Pure: the WebView client and the popup hook both ask it. */
final class NavigationPolicy {
    enum Decision { IN_APP, EXTERNAL, REFUSE }

    /** Intent extra a debug build reads for its start URL. */
    static final String START_URL_EXTRA = "im.plrs.passbook.reader.START_URL";

    private NavigationPolicy() {}

    /**
     * In-app: the configured origin, the bundled page, and PassBook hosts on the default port. Another https host
     * leaves the app. Anything that is not plain https, or carries userinfo or a bad port, is refused.
     */
    static Decision decide(String url, String configuredOrigin) {
        String origin = ReaderConfig.originOf(url == null ? "" : url);
        if (origin.isEmpty()) return Decision.REFUSE;
        if (origin.equals(configuredOrigin) || origin.equals(ReaderConfig.LOCAL_ORIGIN)) return Decision.IN_APP;
        if (ReaderConfig.isPassBookHost(url) && !origin.substring("https://".length()).contains(":")) return Decision.IN_APP;
        return Decision.EXTERNAL;
    }

    /**
     * The URL a debug build starts on instead of the saved one: https to one local origin (loopback, the emulator's
     * host alias, a private LAN address, .local or .localhost). Null for release builds or anything else.
     */
    static String debugStartUrl(boolean debug, String requested) {
        if (!debug || requested == null || requested.length() > 2048 || ReaderConfig.originOf(requested).isEmpty()) return null;
        try {
            String host = new URI(requested).getHost().toLowerCase(Locale.ROOT);
            return isLocalHost(host) ? requested : null;
        } catch (URISyntaxException | NullPointerException exception) { return null; }
    }

    static boolean isLocalHost(String host) {
        if (host.equals("localhost") || host.endsWith(".localhost") || host.endsWith(".local") || host.equals("10.0.2.2")) return true;
        String[] parts = host.split("\\.");
        if (parts.length != 4) return false;
        int[] octets = new int[4];
        for (int index = 0; index < 4; index++) {
            if (!parts[index].matches("\\d{1,3}")) return false;
            octets[index] = Integer.parseInt(parts[index]);
            if (octets[index] > 255) return false;
        }
        return octets[0] == 127 || octets[0] == 10 || (octets[0] == 192 && octets[1] == 168)
            || (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31);
    }
}
