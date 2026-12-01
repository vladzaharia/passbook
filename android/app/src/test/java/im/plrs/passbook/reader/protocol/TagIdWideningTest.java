package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The widened TagRead: ISO 15693 and FeliCa 8-byte ids, tag type, and the MSB-first ISO 15693 order. */
public class TagIdWideningTest {
    @Test public void eightByteIdsAreReportable() {
        assertTrue(NdefReader.uidReportable(new byte[8]));
        assertFalse(NdefReader.uidReportable(new byte[5]));
        assertFalse(NdefReader.uidReportable(null));
    }

    @Test public void techNamesCoverNfcVAndNfcF() {
        assertEquals("v", NdefReader.techName(false, false, false, true, false));
        assertEquals("f", NdefReader.techName(false, false, false, false, true));
        assertEquals("a", NdefReader.techName(false, true, false, true, false));
    }

    @Test public void nfcVAndNfcFReadByTheirId() {
        assertNull(NdefReader.tagAccess(true, false, false, false, true, false, 8));
        assertNull(NdefReader.tagAccess(true, false, false, false, false, true, 8));
        assertEquals("UNSUPPORTED_TAG", NdefReader.tagAccess(true, false, false, false, false, false, 8));
    }

    @Test public void tagTypes() {
        assertEquals("type4", NdefReader.tagType(true, 0x20, false, false));
        assertEquals("type2", NdefReader.tagType(false, 0, false, false));
        assertEquals("classic", NdefReader.tagType(false, 0x08, false, false));
        assertEquals("type5", NdefReader.tagType(false, -1, true, false));
        assertEquals("type3", NdefReader.tagType(false, -1, false, true));
        assertNull(NdefReader.tagType(false, -1, false, false));
    }

    @Test public void nfcVIdIsReversedToMsbFirst() {
        // Android's getId() gives an ISO 15693 UID LSB-first; the contract wants it starting E0.
        assertEquals("E0040100A1B2C3D4", ApduAllowList.canonicalTagUid("D4C3B2A1000104E0", "v", "lsb"));
        assertEquals("04AABBCC", ApduAllowList.canonicalTagUid("04aabbcc", "a", "lsb"));
    }

    @Test public void chipNamesAreContractNames() {
        assertEquals("NTAG216", ApduAllowList.chipName("ntag216"));
        assertNull(ApduAllowList.chipName("unknown"));
    }

    @Test public void nativeUidReversesIso15693AndRequiresE0() {
        // getId() is LSB-first: the reversed ID must start E0, else no uid is sent.
        assertEquals("E0040100A1B2C3D4", ApduAllowList.nativeUid("d4c3b2a1000104e0", "v"));
        assertNull(ApduAllowList.nativeUid("e0040100a1b2c3d4", "v")); // already MSB-first by mistake: starts D4 once reversed
        assertNull(ApduAllowList.nativeUid("0102030405060708", "v"));
        assertEquals("04aabbcc", ApduAllowList.nativeUid("04aabbcc", "a"));
        assertEquals("0102030405060708", ApduAllowList.nativeUid("0102030405060708", "f"));
    }

    @Test public void hexIsAsciiOnly() {
        assertNotNull(ApduAllowList.toBytes("00a4"));
        assertNull(ApduAllowList.toBytes("\uFF10\uFF10"));
        assertNull(ApduAllowList.toBytes("0\u0661"));
        assertFalse(ApduAllowList.isApduAllowed("\uFF10\uFF10A4040007D276000085010100", ApduAllowList.Intent.WRITE, ApduAllowList.Options.of(false)));
    }
}
