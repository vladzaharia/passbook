package im.plrs.passbook.reader;

import android.content.Context;
import android.content.RestrictionsManager;
import android.os.Bundle;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.regex.Pattern;

/**
 * Managed configuration (res/xml/app_restrictions.xml). Every value is checked against PassBook's hosts; one that fails
 * is dropped and the saved setting stays.
 */
record ManagedConfig(String startUrl, String pairUrl) {
    static final ManagedConfig NONE = new ManagedConfig(null, null);
    private static final Pattern PAIR = Pattern.compile("pair=[A-Za-z0-9_-]{1,64}");

    static ManagedConfig of(String startUrl, String pairUrl) {
        return new ManagedConfig(validStart(startUrl), validPair(pairUrl));
    }

    static ManagedConfig read(Context context) {
        try {
            RestrictionsManager manager = (RestrictionsManager) context.getSystemService(Context.RESTRICTIONS_SERVICE);
            Bundle bundle = manager == null ? null : manager.getApplicationRestrictions();
            if (bundle == null) return NONE;
            return of(bundle.getString("startUrl"), bundle.getString("pairUrl"));
        } catch (RuntimeException unreadable) { return NONE; }
    }

    /** Extra verifier origins an administrator allows Settings to switch to (release builds). */
    static java.util.List<String> allowedOrigins(Context context) {
        try {
            RestrictionsManager manager = (RestrictionsManager) context.getSystemService(Context.RESTRICTIONS_SERVICE);
            Bundle bundle = manager == null ? null : manager.getApplicationRestrictions();
            return VerifierOriginPolicy.parse(bundle == null ? null : bundle.getString("allowedOrigins"));
        } catch (RuntimeException unreadable) { return java.util.List.of(); }
    }

    /** The managed {@code dedicated} restriction: this device is a dedicated kiosk and may take the HOME role. */
    static boolean dedicated(Context context) {
        try {
            RestrictionsManager manager = (RestrictionsManager) context.getSystemService(Context.RESTRICTIONS_SERVICE);
            Bundle bundle = manager == null ? null : manager.getApplicationRestrictions();
            return bundle != null && bundle.getBoolean("dedicated", false);
        } catch (RuntimeException unreadable) { return false; }
    }

    /** The saved config with the managed start URL in place of its own. */
    ReaderConfig apply(ReaderConfig base) {
        if (startUrl == null || startUrl.equals(base.verifierUrl())) return base;
        return new ReaderConfig(startUrl, base.passTypeIds(), base.barcodeAction(), base.barcodeExtra(), base.unverifiedScanners());
    }

    /** https, a PassBook host on the default port, no fragment. Null otherwise. */
    static String validStart(String value) {
        String url = clean(value);
        if (url == null || url.contains("#") || !trusted(url)) return null;
        return url;
    }

    /** https, a PassBook host, path /scan, no query, and a {@code #pair=CODE} fragment. Null otherwise. */
    static String validPair(String value) {
        String url = clean(value);
        if (url == null || !trusted(url)) return null;
        try {
            URI uri = new URI(url);
            boolean ok = "/scan".equals(uri.getPath()) && uri.getRawQuery() == null
                && uri.getRawFragment() != null && PAIR.matcher(uri.getRawFragment()).matches();
            return ok ? url : null;
        } catch (URISyntaxException bad) { return null; }
    }

    private static String clean(String value) {
        if (value == null) return null;
        String url = value.trim();
        return url.isEmpty() || url.length() > 2048 ? null : url;
    }

    private static boolean trusted(String url) {
        String origin = ReaderConfig.originOf(url);
        return !origin.isEmpty() && ReaderConfig.isPassBookHost(url) && !origin.substring("https://".length()).contains(":");
    }
}
