package im.plrs.passbook.reader;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Set;

/** What {@code openSettings} and {@code openWindow} accept, with no Android types so it can be tested on the JVM. */
final class ShellPolicy {
    static final Set<String> SETTINGS_TARGETS = Set.of("app", "shell", "camera", "bluetooth", "nfc");
    static final int MAX_ID = 100;
    static final int MAX_PATH = 512;

    private ShellPolicy() {}

    static boolean validId(String id) { return id != null && !id.isEmpty() && id.length() <= MAX_ID; }

    /**
     * The URL for a second window, or null when the kind or path is refused. {@code admin} opens under /admin and
     * {@code customer} under /scan; paths are plain in-app paths, never under /auth, with no dot segments.
     */
    static String windowUrl(String origin, String kind, String path) {
        if (origin == null || origin.isEmpty() || kind == null || !validPath(path)) return null;
        String base = switch (kind) {
            case "admin" -> "/admin";
            case "customer" -> "/scan";
            default -> null;
        };
        return base != null && under(path, base) ? origin + path : null;
    }

    /** The same checks on a full URL, for the window that receives it. */
    static boolean validWindowUrl(String url, String devOrigin) {
        String origin = ReaderConfig.originOf(url == null ? "" : url);
        if (origin.isEmpty() || !TrustedOrigin.isTrusted(origin, devOrigin) || !url.startsWith(origin)) return false;
        String path = url.substring(origin.length());
        return validPath(path) && (under(path, "/admin") || under(path, "/scan"));
    }

    private static boolean under(String path, String base) {
        if (!path.startsWith(base)) return false;
        return path.length() == base.length() || "/?".indexOf(path.charAt(base.length())) >= 0;
    }

    static boolean validPath(String path) {
        if (path == null || path.isEmpty() || path.length() > MAX_PATH || path.charAt(0) != '/') return false;
        if (path.startsWith("//") || path.contains("\\") || path.contains("#")) return false;
        for (int index = 0; index < path.length(); index++) if (path.charAt(index) <= 0x20 || path.charAt(index) == 0x7f) return false;
        String bare = path.split("\\?", 2)[0];
        if (bare.indexOf('%') >= 0) {
            try { bare = URLDecoder.decode(bare.replace("+", "%2B"), StandardCharsets.UTF_8.name()); }
            catch (IllegalArgumentException | java.io.UnsupportedEncodingException malformed) { return false; }
            if (bare.isEmpty() || bare.charAt(0) != '/' || bare.startsWith("//") || bare.contains("\\")) return false;
            for (int index = 0; index < bare.length(); index++) if (bare.charAt(index) <= 0x20 || bare.charAt(index) == 0x7f) return false;
        }
        if (bare.equals("/auth") || bare.startsWith("/auth/")) return false;
        for (String segment : bare.split("/")) {
            if (segment.matches("(?i)(\\.|\\.\\.|%2e|%2e%2e|\\.%2e|%2e\\.)")) return false;
        }
        return true;
    }
}
