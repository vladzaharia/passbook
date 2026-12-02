package im.plrs.passbook.reader;

import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import android.nfc.tech.IsoDep;
import android.nfc.tech.NfcA;
import org.junit.Test;

public final class TagSessionIoTest {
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
