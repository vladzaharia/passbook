package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import android.nfc.tech.IsoDep;
import android.nfc.tech.NfcA;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.Type2Capture;
import org.junit.Test;

public final class TagSessionIoTest {
    @Test public void signedRecordRequiresNegotiationAndCompleteIdentity() throws Exception {
        var uri = new NdefReader.Ndef("U", "https://passbook.mobile/t/abcdefghijklmnopqrstuv", new Type2Capture("present", "AA"));
        var tag = new NdefReader.Tag("04a2240bff6e80", false, "a", uri, "type2", null, null, null, null);
        var legacy = NfcHandler.tagJson(tag);
        assertFalse(legacy.has("record"));
        assertTrue(legacy.getBoolean("incomplete"));
        var read = NfcHandler.tagJson(tag, true);
        assertFalse(read.has("incomplete"));
        assertEquals("AA", read.getJSONObject("record").getString("bytes"));
        assertEquals(uri.value(), read.getJSONObject("ndef").getString("value"));
        var random = new NdefReader.Tag("08aabbcc", true, "a", uri, "type2", null, null, null, null);
        var incomplete = NfcHandler.tagJson(random, true);
        assertTrue(incomplete.getBoolean("incomplete"));
        assertEquals("malformed", incomplete.getJSONObject("record").getString("state"));
        assertFalse(incomplete.getJSONObject("record").has("bytes"));
    }

    @Test public void closeSwallowsAStaleTagAndClosesBoth() throws Exception {
        IsoDep isoDep = mock(IsoDep.class);
        NfcA nfcA = mock(NfcA.class);
        doThrow(new SecurityException("Tag ( ID: 04AABBCC ) is out of date")).when(isoDep).close();
        new TagSessionIo.Held(null, null, "unknown", null, isoDep, nfcA).close();
        verify(nfcA).close();
    }

    @Test public void closeWithoutTechsIsQuiet() {
        new TagSessionIo.Held(null, null, "unknown", null, null, null).close();
    }
}
