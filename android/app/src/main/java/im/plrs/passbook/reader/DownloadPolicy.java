package im.plrs.passbook.reader;

import java.util.Locale;
import java.util.Set;

/** Which page downloads the shell takes, and how their names and types are cleaned. Pure: no Android types. */
final class DownloadPolicy {
    static final long MAX_BLOB_BYTES = 25L << 20;
    static final long MAX_DOWNLOAD_BYTES = 100L << 20;
    static final int MAX_NAME = 100;
    static final String FALLBACK_NAME = "download";
    private static final Set<String> RISKY = Set.of("apk", "xapk", "apks", "apkm", "aab", "exe", "bat", "cmd", "sh", "jar", "dex", "scr", "msi", "com",
        "html", "htm", "xhtml", "xht", "svg", "svgz", "js", "mjs", "hta", "ps1", "vbs", "wsf", "lnk", "dmg", "pkg", "deb", "rpm");
    private static final Set<String> BLOCKED_MIME = Set.of("application/vnd.android.package-archive", "application/x-authorware-bin",
        "application/vnd.android.package-archive-bundle", "text/html", "application/xhtml+xml", "image/svg+xml", "text/javascript",
        "application/javascript", "application/x-javascript", "application/x-msdownload", "application/x-sh", "application/x-shellscript",
        "application/java-archive", "application/x-apple-diskimage");

    enum Kind { HTTPS, BLOB, REFUSED_ORIGIN, REFUSED_SIZE, REFUSED_SCHEME }

    private DownloadPolicy() {}

    /** {@code contentLength} is the server's claim; 0 or less means unknown. */
    static Kind decide(String url, boolean pageTrusted, String configuredOrigin, String devOrigin, long contentLength) {
        if (url == null || !pageTrusted) return Kind.REFUSED_ORIGIN;
        boolean blob = url.startsWith("blob:");
        String origin = ReaderConfig.originOf(blob ? url.substring("blob:".length()) : url);
        if (origin.isEmpty()) return Kind.REFUSED_SCHEME;
        if (!origin.equals(configuredOrigin) || !TrustedOrigin.isTrusted(origin, devOrigin)) return Kind.REFUSED_ORIGIN;
        if (contentLength > (blob ? MAX_BLOB_BYTES : MAX_DOWNLOAD_BYTES)) return Kind.REFUSED_SIZE;
        return blob ? Kind.BLOB : Kind.HTTPS;
    }

    /** True for an installable or active type, by extension or by mime. */
    static boolean blockedType(String name, String mime) {
        String ext = extension(name);
        return RISKY.contains(ext) || BLOCKED_MIME.contains(cleanMime(mime));
    }

    /** The type handed to the share sheet: from a short allow-list by extension, else by mime, else octet-stream. */
    static String shareMime(String name, String mime) {
        String byExt = switch (extension(name)) {
            case "csv" -> "text/csv";
            case "pdf" -> "application/pdf";
            case "png" -> "image/png";
            case "jpg", "jpeg" -> "image/jpeg";
            case "json" -> "application/json";
            case "txt" -> "text/plain";
            case "zip" -> "application/zip";
            default -> "";
        };
        if (!byExt.isEmpty()) return byExt;
        String clean = cleanMime(mime);
        return switch (clean) {
            case "text/csv", "application/pdf", "image/png", "image/jpeg", "application/json", "text/plain", "application/zip" -> clean;
            default -> "application/octet-stream";
        };
    }

    private static String extension(String name) {
        int dot = name == null ? -1 : name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /** A bare file name: no path, no control or reserved characters, no leading dot, bounded, never an installable type. */
    static String sanitizeName(String raw, String mime) {
        String name = raw == null ? "" : raw;
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        StringBuilder clean = new StringBuilder();
        for (int index = 0; index < name.length(); index++) {
            char c = name.charAt(index);
            boolean bad = c < 0x20 || c == 0x7f || "<>:\"|?*%".indexOf(c) >= 0 || Character.isISOControl(c);
            clean.append(bad ? '_' : c);
        }
        name = clean.toString().strip();
        while (name.startsWith(".")) name = name.substring(1).strip();
        while (name.endsWith(".") || name.endsWith(" ")) name = name.substring(0, name.length() - 1);
        if (name.isEmpty()) name = FALLBACK_NAME;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot + 1) : "";
        if (ext.length() > 10) { stem = name; ext = ""; }
        if (RISKY.contains(ext.toLowerCase(Locale.ROOT))) ext = "bin";
        if (ext.isEmpty() && dot <= 0) ext = extensionFor(mime);
        int room = MAX_NAME - (ext.isEmpty() ? 0 : ext.length() + 1);
        if (stem.length() > room) stem = stem.substring(0, room);
        return ext.isEmpty() ? stem : stem + "." + ext;
    }

    private static String extensionFor(String mime) {
        return switch (cleanMime(mime)) {
            case "application/pdf" -> "pdf";
            case "text/csv" -> "csv";
            case "application/json" -> "json";
            case "text/plain" -> "txt";
            case "application/zip" -> "zip";
            case "image/png" -> "png";
            case "image/jpeg" -> "jpg";
            default -> "";
        };
    }

    /** A bare lowercase {@code type/subtype}, else {@code application/octet-stream}. */
    static String cleanMime(String mime) {
        if (mime == null) return "application/octet-stream";
        String base = mime.split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
        return base.matches("[a-z0-9][a-z0-9!#$&^_.+-]{0,60}/[a-z0-9][a-z0-9!#$&^_.+-]{0,100}") ? base : "application/octet-stream";
    }
}
