package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.Test;

public final class ReaderModelTest {
    @Test public void modelFromProductName() {
        assertEquals("acr1555u", ReaderModel.model("ACS ACR1555U-A1 Reader"));
        assertEquals("acr1552u", ReaderModel.model("ACR1552 CL Reader"));
        assertEquals("ccid", ReaderModel.model("ACR1252 CL Reader"));
        assertEquals("ccid", ReaderModel.model(null));
    }

    @Test public void onlyKnownContactlessProductsAreClaimed() {
        assertTrue(ReaderModel.isKnownProduct("ACS ACR1555U-A1 Reader"));
        assertTrue(ReaderModel.isKnownProduct("ACR1552 CL Reader"));
        assertTrue(ReaderModel.isKnownProduct("ACR1252 CL Reader"));
        assertTrue(ReaderModel.isKnownProduct("ACS ACR122U PICC Interface"));
        assertFalse(ReaderModel.isKnownProduct("ACR39U ICC Reader"));
        assertFalse(ReaderModel.isKnownProduct("CryptoMate64"));
        assertFalse(ReaderModel.isKnownProduct(null));
    }

    @Test public void idIsOpaqueAndStable() {
        byte[] salt = new byte[16];
        String id = ReaderModel.readerId(salt, "SN12345678");
        assertTrue(id.matches("r-[0-9a-f]{8}"));
        assertEquals(id, ReaderModel.readerId(salt, "SN12345678"));
        assertNotEquals(id, ReaderModel.readerId(new byte[] {1}, "SN12345678"));
        assertFalse(id.contains("5678"));
    }

    @Test public void labelKeepsFourOfTheSerial() {
        assertEquals("ACR1552U 5678", ReaderModel.label("acr1552u", "SN12345678"));
        assertEquals("Reader 9", ReaderModel.label("ccid", "9"));
        assertEquals("ACR1555U", ReaderModel.label("acr1555u", null));
    }

    @Test public void firmwareText() {
        byte[] answer = new byte[5 + 13];
        byte[] text = "ACR1555U_V1.3.1".getBytes(StandardCharsets.US_ASCII);
        answer[0] = (byte) 0xE1; answer[4] = (byte) text.length;
        System.arraycopy(text, 0, answer, 5, 13);
        assertEquals("ACR1555U_V1.3", ReaderModel.firmware(answer));
        assertNull(ReaderModel.firmware(new byte[] {(byte) 0xE1, 0, 0, 0, 0}));
        assertNull(ReaderModel.firmware(new byte[] {0x00, 0, 0, 0, 3, 'a', 'b', 'c'}));
        assertNull(ReaderModel.firmware(null));
    }

    @Test public void compactReadsAreNegotiatedPerUsbSlot() {
        String model = ReaderModel.model("ACS ACR1555U-A1 Reader");
        assertEquals(List.of("tagReadRecord"), ReaderModel.recordReads(model, "ready", true));
        assertEquals(List.of("tagReadRecord"), ReaderModel.recordReads(model, "card", true));
        assertTrue(ReaderModel.recordReads(model, "ready", false).isEmpty());
        assertTrue(ReaderModel.recordReads(model, "disconnected", true).isEmpty());
        assertTrue(ReaderModel.recordReads(model, "needs-permission", true).isEmpty());
        assertTrue(ReaderModel.recordReads("ccid", "ready", true).isEmpty());
        assertTrue(ReaderModel.recordReads("acr1552u", "ready", true).isEmpty());
    }

    @Test public void passThroughFloor() {
        assertTrue(ReaderModel.passThrough("acr1555u", "ACR1555U_V1.3.1"));
        assertTrue(ReaderModel.passThrough("acr1555u", "ACR1555U_V1.10.0"));
        assertTrue(ReaderModel.passThrough("acr1555u", "2.0.0"));
        assertFalse(ReaderModel.passThrough("acr1555u", "ACR1555U_V1.3.0"));
        assertFalse(ReaderModel.passThrough("acr1555u", "ACR1555U_V1.2.9"));
        assertFalse(ReaderModel.passThrough("acr1555u", "no digits"));
        assertFalse(ReaderModel.passThrough("acr1555u", null));
        assertFalse("ACR1552U floor is unrecorded (G9)", ReaderModel.passThrough("acr1552u", "ACR1552U_V9.9.9"));
        assertFalse(ReaderModel.passThrough("ccid", "1.3.1"));
    }
}
