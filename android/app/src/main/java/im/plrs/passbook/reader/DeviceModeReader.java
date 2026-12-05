package im.plrs.passbook.reader;

import android.webkit.CookieManager;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * The shell's own read of {@code GET /api/v1/scan/device/type} (NX0d): app origin only, the device cookie from the cookie jar,
 * no redirect, no cache. A blocking call: run it off the main thread.
 */
final class DeviceModeReader {
    static final String COOKIE = "__Host-wallet_scan";
    /** The API path, as iOS reads it ({@code DeviceModeIO.path}); {@code /scan/...} alone is the page. */
    static final String PATH = "/api/v1/scan/device/type";
    private static final int MAX_BODY = 16 * 1024;
    private static final int TIMEOUT_MS = 10_000;

    private DeviceModeReader() { }

    /** The {@code name=value} pair of the device cookie out of a {@code Cookie} header value, or null. */
    static String deviceCookie(String header) {
        if (header == null) return null;
        for (String part : header.split(";")) {
            String pair = part.trim();
            if (!pair.startsWith(COOKIE + "=")) continue;
            String value = pair.substring(COOKIE.length() + 1);
            if (value.isEmpty() || value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) return null;
            return pair;
        }
        return null;
    }

    /** Release: a PassBook host only. The dev origin is read in a debug build only (review-a10 H1). */
    static boolean readable(String origin) { return readable(origin, BuildConfig.DEBUG, BuildConfig.DEV_ORIGIN); }

    static boolean readable(String origin, boolean debug, String devOrigin) {
        if (origin == null || !origin.startsWith("https://") || origin.equals(ReaderConfig.LOCAL_ORIGIN)) return false;
        return ReaderConfig.isPassBookHost(origin) || (debug && !devOrigin.isEmpty() && devOrigin.equals(origin));
    }

    static String url(String origin) { return origin + PATH; }

    static DeviceModeRead read(String origin) {
        if (!readable(origin)) return DeviceModeRead.FAILED.withOrigin(origin);
        String cookie = deviceCookie(CookieManager.getInstance().getCookie(origin));
        if (cookie == null) return DeviceModeRead.NO_COOKIE.withOrigin(origin);
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url(origin)).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Cookie", cookie);
            connection.setRequestProperty("Cache-Control", "no-cache");
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            boolean redirected = status >= 300 && status < 400;
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return DeviceModeRead.parse(status, redirected, connection.getContentType(), body(stream)).withOrigin(origin);
        } catch (IOException | RuntimeException failure) {
            return DeviceModeRead.FAILED.withOrigin(origin);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** At most {@code MAX_BODY} + 1 bytes: a longer body fails the parse by its length. */
    private static String body(InputStream stream) throws IOException {
        if (stream == null) return "";
        try (InputStream in = stream) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[2048];
            int n;
            while (out.size() <= MAX_BODY && (n = in.read(buffer)) > 0) out.write(buffer, 0, n);
            return out.toString("UTF-8");
        }
    }
}
