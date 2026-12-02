package im.plrs.passbook.reader;

import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.util.Locale;
import java.util.Set;

/** Where a main-frame navigation or popup goes. Pure: the WebView client and the popup hook both ask it. */
final class NavigationPolicy {
    /**
     * SIGN_IN: the web OIDC start, which the app answers with native sign-in. ISSUER: the identity provider, whose
     * pages never load in this WebView or in the shared browser.
     */
    enum Decision { IN_APP, EXTERNAL, REFUSE, SIGN_IN, ISSUER }

    /** The web OIDC start path; native sign-in replaces it. */
    static final String OIDC_START = "/auth/oidc/start";
    /** The identity provider's hosts (wrangler OIDC_ISSUER). */
    static final Set<String> ISSUER_HOSTS = Set.of("id.plrs.im");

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
        if (ISSUER_HOSTS.contains(origin.substring("https://".length()))) return Decision.ISSUER;
        boolean inApp = origin.equals(configuredOrigin) || origin.equals(ReaderConfig.LOCAL_ORIGIN)
            || (ReaderConfig.isPassBookHost(url) && !origin.substring("https://".length()).contains(":"));
        if (!inApp) return Decision.EXTERNAL;
        return OIDC_START.equals(pathOf(url)) ? Decision.SIGN_IN : Decision.IN_APP;
    }

    /** What the web OIDC start asked for, as native sign-in takes it. */
    record SignInRequest(String next, boolean stepUp, boolean promptLogin) {}

    /** {@code next} only when it is an in-app path outside /auth, else the scanner; {@code max_age=0} is a step-up. */
    static SignInRequest signInRequest(String url) {
        String next = param(url, "next");
        return new SignInRequest(next != null && SignInHandler.validNext(next) ? next : "/scan",
            "0".equals(param(url, "max_age")), "login".equals(param(url, "prompt")));
    }

    /**
     * Where an issuer navigation goes instead, once its URL names a {@code post_logout_redirect_uri} (the end-session
     * redirect): that URI when it is an in-app page without a fragment, else the scanner. Null for any other issuer
     * page: it just stops.
     */
    static String logoutTarget(String url, String configuredOrigin) {
        String target = param(url, "post_logout_redirect_uri");
        if (target == null) return null;
        return decide(target, configuredOrigin) == Decision.IN_APP && !target.contains("#") ? target : configuredOrigin + "/scan";
    }

    private static String pathOf(String url) {
        try { return new URI(url).getPath(); } catch (URISyntaxException bad) { return null; }
    }

    /** The first value of a query parameter, decoded; null when absent or undecodable. */
    private static String param(String url, String name) {
        try {
            String query = new URI(url).getRawQuery();
            if (query == null) return null;
            for (String pair : query.split("&")) {
                if (pair.startsWith(name + "=")) return URLDecoder.decode(pair.substring(name.length() + 1), "UTF-8");
            }
        } catch (URISyntaxException | IllegalArgumentException | java.io.UnsupportedEncodingException bad) { return null; }
        return null;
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
