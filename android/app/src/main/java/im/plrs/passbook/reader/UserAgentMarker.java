package im.plrs.passbook.reader;

/** The marker the server reads with {@code parseNativeUserAgent}: {@code PassBookStaff/<version> (android)}. */
final class UserAgentMarker {
    private UserAgentMarker() {}

    /** The marker for a version name, or empty when the version would not match the server's pattern. */
    static String marker(String version) {
        if (version == null || !version.matches("[0-9A-Za-z][0-9A-Za-z.+-]{0,31}")) return "";
        return "PassBookStaff/" + version + " (android)";
    }

    static String append(String userAgent, String version) {
        String marker = marker(version);
        if (marker.isEmpty() || userAgent == null) return userAgent;
        return userAgent + " " + marker;
    }
}
