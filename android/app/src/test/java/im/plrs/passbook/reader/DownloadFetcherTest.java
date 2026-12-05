package im.plrs.passbook.reader;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import org.junit.Test;

public class DownloadFetcherTest {
    @Test public void copiesUpToTheCap() throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertEquals(100, DownloadFetcher.copyCapped(new ByteArrayInputStream(new byte[100]), out, 100));
        assertEquals(100, out.size());
    }

    @Test public void stopsOneByteOverTheCapWithoutALength() {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        DownloadFetcher.FetchException failure = assertThrows(DownloadFetcher.FetchException.class,
            () -> DownloadFetcher.copyCapped(new ByteArrayInputStream(new byte[101]), out, 100));
        assertEquals("download.too_large", failure.code);
        assertTrue(out.size() <= 100);
    }

    @Test public void emptyBodyCopiesNothing() throws IOException {
        assertEquals(0, DownloadFetcher.copyCapped(new ByteArrayInputStream(new byte[0]), new ByteArrayOutputStream(), 10));
    }
}
