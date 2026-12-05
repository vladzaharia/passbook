package im.plrs.passbook.reader;

import android.webkit.CookieManager;
import im.plrs.passbook.reader.protocol.TagHold;
import im.plrs.passbook.reader.protocol.TagLock;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;

/**
 * The shell's own check of a write or program hold (A11, G-1/G-2): it fetches {@code GET /api/v1/scan/tags/writes/{id}/hold} from the
 * pinned app origin with the scanner session cookie, the held tag's UID in {@code x-tag-uid}, no redirect and no cache, then runs
 * {@link TagHold#parse} and {@link TagHold#verify}. Everything else is {@code HOLD_UNVERIFIED}: no cookie, offline, a status other
 * than 200, a redirect, a body that does not parse. Blocking: run it off the main thread. Never logs the hold, the UID or the cookie.
 */
final class HoldVerifier {
    /** The body of the hold fetch, or null when it could not be had (status other than 200, redirect, offline). */
    interface Source { String body(String holdId, String uid); }

    private static final Pattern HOLD_ID = Pattern.compile("^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$");
    private static final Pattern UID = Pattern.compile("^[0-9a-fA-F]{8}$|^[0-9a-fA-F]{14}$|^[0-9a-fA-F]{16}$|^[0-9a-fA-F]{20}$");
    private static final int MAX_BODY = 4 * 1024;
    private static final int TIMEOUT_MS = 10_000;

    private HoldVerifier() { }

    /** A hold id as the bridge carries it: a UUIDv7. Anything else never reaches a URL. */
    static boolean validHoldId(String id) { return id != null && HOLD_ID.matcher(id).matches(); }

    /** The verdict for {@code holdId} against the held tag {@code uid}; {@code wall} is read after the fetch. */
    static TagHold.Verdict verify(Source source, String holdId, String intent, String uid, LongSupplier wall) {
        if (source == null || !validHoldId(holdId) || uid == null || !UID.matcher(uid).matches()) return fail();
        String body;
        try { body = source.body(holdId, uid); } catch (RuntimeException failure) { return fail(); }
        TagHold hold = TagHold.parse(body);
        if (hold == null) return fail();
        return TagHold.verify(hold, holdId, intent, uid, wall.getAsLong());
    }

    private static TagHold.Verdict fail() { return new TagHold.Verdict(TagHold.UNVERIFIED, TagLock.NONE, 0, null, null); }

    /** The live source for the configured origin; one that is not a PassBook origin (or has no cookie) answers nothing. */
    static Source live(String origin) {
        return (holdId, uid) -> {
            if (!DeviceModeReader.readable(origin)) return null;
            String cookie = DeviceModeReader.deviceCookie(CookieManager.getInstance().getCookie(origin));
            return cookie == null ? null : fetch(origin, cookie, holdId, uid);
        };
    }

    /** The hold URL under the API root; the id is validated, then encoded. */
    static String url(String origin, String holdId) {
        if (!validHoldId(holdId)) throw new IllegalArgumentException("hold id");
        try { return origin + "/api/v1/scan/tags/writes/" + java.net.URLEncoder.encode(holdId, "UTF-8") + "/hold"; }
        catch (java.io.UnsupportedEncodingException never) { throw new IllegalStateException(never); }
    }

    /** One fetch: the body on a 200, else null. {@code base} is not checked here ({@link #live} does). */
    static String fetch(String base, String cookie, String holdId, String uid) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url(base, holdId)).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Cookie", cookie);
            connection.setRequestProperty("x-tag-uid", uid.toUpperCase(Locale.ROOT));
            connection.setRequestProperty("Cache-Control", "no-cache");
            connection.setRequestProperty("Accept", "application/json");
            if (connection.getResponseCode() != 200) return null;
            String type = connection.getContentType();
            if (type == null || !type.toLowerCase(Locale.ROOT).startsWith("application/json")) return null;
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[1024];
                int n;
                while (out.size() <= MAX_BODY && (n = in.read(buffer)) > 0) out.write(buffer, 0, n);
                return out.size() > MAX_BODY ? null : out.toString("UTF-8");
            }
        } catch (IOException | RuntimeException failure) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
