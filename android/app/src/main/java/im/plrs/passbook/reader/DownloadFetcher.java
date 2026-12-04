package im.plrs.passbook.reader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Fetches an https download in the app so the session cookie only ever goes to the page's own origin. Redirects are
 * refused, not followed, and the size cap is enforced while streaming, not from the server's claim.
 */
final class DownloadFetcher {
    /** Why a fetch stopped; the code goes to the log, never the URL. */
    static final class FetchException extends IOException {
        final String code;
        FetchException(String code) { super(code); this.code = code; }
    }

    record Result(String mime) { }

    private DownloadFetcher() {}

    static Result fetch(String url, String cookie, String userAgent, File target, long max) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            if (cookie != null) connection.setRequestProperty("Cookie", cookie);
            if (userAgent != null) connection.setRequestProperty("User-Agent", userAgent);
            int status = connection.getResponseCode();
            if (status / 100 == 3) throw new FetchException("download.redirect");
            if (status != 200) throw new FetchException("download.status");
            long declared = connection.getContentLengthLong();
            if (declared > max) throw new FetchException("download.too_large");
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(target)) {
                copyCapped(in, out, max);
            } catch (IOException failure) {
                target.delete();
                throw failure;
            }
            return new Result(connection.getContentType());
        } finally {
            connection.disconnect();
        }
    }

    /** Copies at most {@code max} bytes; one more byte than that is {@code download.too_large}. */
    static long copyCapped(InputStream in, OutputStream out, long max) throws IOException {
        byte[] buffer = new byte[16 * 1024];
        long total = 0;
        int read;
        while ((read = in.read(buffer)) >= 0) {
            total += read;
            if (total > max) throw new FetchException("download.too_large");
            out.write(buffer, 0, read);
        }
        return total;
    }
}
