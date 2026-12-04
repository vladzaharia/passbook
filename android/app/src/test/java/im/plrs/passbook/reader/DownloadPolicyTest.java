package im.plrs.passbook.reader;

import static org.junit.Assert.*;

import org.junit.Test;

public class DownloadPolicyTest {
    private static final String O = "https://passbook.mobile";

    @Test public void namesAreBare() {
        assertEquals("a.pdf", DownloadPolicy.sanitizeName("../../etc/a.pdf", null));
        assertEquals("a.pdf", DownloadPolicy.sanitizeName("C:\\x\\a.pdf", null));
        assertEquals("a_b.csv", DownloadPolicy.sanitizeName("a?b.csv", null));
        assertEquals("hidden.txt", DownloadPolicy.sanitizeName("..hidden.txt", null));
    }

    @Test public void emptyFallsBackWithMimeExtension() {
        assertEquals("download", DownloadPolicy.sanitizeName("", null));
        assertEquals("download.pdf", DownloadPolicy.sanitizeName(null, "application/pdf; charset=x"));
        assertEquals("download.csv", DownloadPolicy.sanitizeName("...", "text/csv"));
    }

    @Test public void installableTypesBecomeBin() {
        assertEquals("x.bin", DownloadPolicy.sanitizeName("x.apk", null));
        assertEquals("x.bin", DownloadPolicy.sanitizeName("x.EXE", null));
    }

    @Test public void longNamesKeepExtension() {
        String name = DownloadPolicy.sanitizeName("a".repeat(300) + ".pdf", null);
        assertTrue(name.length() <= DownloadPolicy.MAX_NAME);
        assertTrue(name.endsWith(".pdf"));
    }

    @Test public void mimeCleaned() {
        assertEquals("text/csv", DownloadPolicy.cleanMime("Text/CSV; charset=utf-8"));
        assertEquals("application/octet-stream", DownloadPolicy.cleanMime("bad mime"));
        assertEquals("application/octet-stream", DownloadPolicy.cleanMime(null));
    }

    @Test public void decide() {
        assertEquals(DownloadPolicy.Kind.HTTPS, DownloadPolicy.decide(O + "/f.pdf", true, O, "", 10));
        assertEquals(DownloadPolicy.Kind.BLOB, DownloadPolicy.decide("blob:" + O + "/uuid", true, O, "", -1));
        assertEquals(DownloadPolicy.Kind.REFUSED_ORIGIN, DownloadPolicy.decide("https://evil.com/f", true, O, "", 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_ORIGIN, DownloadPolicy.decide(O + "/f", false, O, "", 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_ORIGIN, DownloadPolicy.decide("blob:https://evil.com/u", true, O, "", 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_SCHEME, DownloadPolicy.decide("data:text/plain;base64,AA==", true, O, "", 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_SCHEME, DownloadPolicy.decide("http://passbook.mobile/f", true, O, "", 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_SIZE, DownloadPolicy.decide(O + "/f", true, O, "", DownloadPolicy.MAX_DOWNLOAD_BYTES + 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_SIZE, DownloadPolicy.decide("blob:" + O + "/u", true, O, "", DownloadPolicy.MAX_BLOB_BYTES + 1));
        assertEquals(DownloadPolicy.Kind.REFUSED_ORIGIN, DownloadPolicy.decide(null, true, O, "", 1));
    }

    @Test public void activeAndInstallableTypesAreBlocked() {
        assertTrue(DownloadPolicy.blockedType("x.bin", "application/vnd.android.package-archive"));
        assertTrue(DownloadPolicy.blockedType("x.bin", "text/html; charset=utf-8"));
        assertTrue(DownloadPolicy.blockedType("x.bin", "image/svg+xml"));
        assertTrue(DownloadPolicy.blockedType("page.html", "text/plain"));
        assertTrue(DownloadPolicy.blockedType("a.aab", null));
        assertTrue(DownloadPolicy.blockedType("a.APKM", null));
        assertTrue(DownloadPolicy.blockedType("a.svg", "image/png"));
        assertFalse(DownloadPolicy.blockedType("a.csv", "text/csv"));
    }

    @Test public void htmlAndSvgNamesBecomeBin() {
        assertEquals("x.bin", DownloadPolicy.sanitizeName("x.html", null));
        assertEquals("x.bin", DownloadPolicy.sanitizeName("x.svg", null));
    }

    @Test public void shareMimeComesFromAnAllowList() {
        assertEquals("text/csv", DownloadPolicy.shareMime("a.csv", "application/vnd.android.package-archive"));
        assertEquals("application/octet-stream", DownloadPolicy.shareMime("a.bin", "application/vnd.android.package-archive"));
        assertEquals("application/octet-stream", DownloadPolicy.shareMime("a", "text/html"));
        assertEquals("application/pdf", DownloadPolicy.shareMime("a", "application/pdf; x=y"));
        assertEquals("image/jpeg", DownloadPolicy.shareMime("a.JPEG", null));
    }
}
