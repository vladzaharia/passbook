package im.plrs.passbook.reader;

/**
 * The origins sign-in may complete on: production, and in debug builds the one dev origin from BuildConfig. Release
 * builds compile an empty dev origin and their manifest has no dev App Link, so only production qualifies there.
 */
final class TrustedOrigin {
    static final String PRODUCTION = "https://passbook.mobile";

    private TrustedOrigin() {}

    static boolean isProduction(String origin) { return PRODUCTION.equals(origin); }

    static boolean isTrusted(String origin) { return isTrusted(origin, BuildConfig.DEV_ORIGIN); }

    static boolean isTrusted(String origin, String devOrigin) {
        if (origin == null || origin.isEmpty()) return false;
        return isProduction(origin) || (!devOrigin.isEmpty() && devOrigin.equals(origin));
    }
}
