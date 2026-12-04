package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/** CCID framing against the byte layouts in the CCID 1.1 specification, and the slot's reply matching. */
public final class CcidTest {
    static byte[] hex(String text) {
        String clean = text.replace(" ", "");
        byte[] out = new byte[clean.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(clean.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    /** A reply message: type, dwLength, slot, seq, bStatus, bError, one type byte, data. */
    static byte[] reply(int type, int slot, int seq, int status, byte[] data) {
        byte[] out = new byte[Ccid.HEADER + data.length];
        out[0] = (byte) type; out[1] = (byte) data.length; out[2] = (byte) (data.length >> 8);
        out[5] = (byte) slot; out[6] = (byte) seq; out[7] = (byte) status;
        System.arraycopy(data, 0, out, Ccid.HEADER, data.length);
        return out;
    }

    @Test public void commandMessages() {
        assertArrayEquals(hex("62 00000000 00 05 00 00 00"), Ccid.iccPowerOn(0, 5));
        assertArrayEquals(hex("63 00000000 00 06 00 00 00"), Ccid.iccPowerOff(0, 6));
        assertArrayEquals(hex("65 00000000 00 07 00 00 00"), Ccid.getSlotStatus(0, 7));
        assertArrayEquals(hex("6F 05000000 00 08 00 00 00 FF CA 00 00 00"), Ccid.xfrBlock(0, 8, hex("FFCA000000")));
        assertArrayEquals(hex("6B 05000000 00 09 00 00 00 E0 00 00 18 00"), Ccid.escape(0, 9, ReaderModel.FIRMWARE_ESCAPE));
    }

    @Test public void lengthIsLittleEndianAcrossFourBytes() {
        byte[] message = Ccid.xfrBlock(1, 0xFF, new byte[0x0123]);
        assertEquals(0x23, message[1] & 0xFF);
        assertEquals(0x01, message[2] & 0xFF);
        assertEquals(1, message[5]);
        assertEquals(0xFF, message[6] & 0xFF);
        assertEquals(Ccid.HEADER + 0x0123, Ccid.totalLength(message));
    }

    @Test public void parsesADataBlock() throws Exception {
        Ccid.Response r = Ccid.parse(hex("80 02000000 00 07 00 00 00 90 00"));
        assertEquals(Ccid.DATA_BLOCK, r.type());
        assertEquals(7, r.seq());
        assertEquals(Ccid.ICC_ACTIVE, r.iccStatus());
        assertEquals(Ccid.CMD_OK, r.commandStatus());
        assertArrayEquals(hex("9000"), r.data());
    }

    @Test public void statusBitsSplit() throws Exception {
        Ccid.Response absent = Ccid.parse(hex("81 00000000 00 01 42 FE 00"));
        assertEquals(Ccid.ICC_ABSENT, absent.iccStatus());
        assertEquals(Ccid.CMD_FAILED, absent.commandStatus());
        assertEquals(0xFE, absent.error());
        assertEquals(Ccid.CMD_TIME_EXTENSION, Ccid.parse(reply(Ccid.DATA_BLOCK, 0, 1, 0x80, new byte[0])).commandStatus());
    }

    @Test public void rejectsMalformedReplies() {
        assertThrows(IOException.class, () -> Ccid.parse(hex("80 02000000 00 07 00 00 00 90")));
        assertThrows(IOException.class, () -> Ccid.parse(hex("80 00000000 00 07")));
        assertThrows(IOException.class, () -> Ccid.parse(hex("62 00000000 00 07 00 00 00")));
        assertThrows(IOException.class, () -> Ccid.parse(hex("80 FFFFFFFF 00 07 00 00 00")));
        assertEquals(-1, Ccid.totalLength(hex("80 FFFFFFFF 00 07 00 00 00")));
    }

    @Test public void slotChangeInterrupts() {
        assertEquals(new Ccid.SlotChange(true, true), Ccid.parseSlotChange(hex("50 03"), 0));
        assertEquals(new Ccid.SlotChange(false, true), Ccid.parseSlotChange(hex("50 02"), 0));
        assertEquals(new Ccid.SlotChange(true, false), Ccid.parseSlotChange(hex("50 01"), 0));
        assertEquals(new Ccid.SlotChange(true, true), Ccid.parseSlotChange(hex("50 0C"), 1));
        assertEquals(new Ccid.SlotChange(false, false), Ccid.parseSlotChange(hex("50 03"), 1));
        assertNull(Ccid.parseSlotChange(hex("51 00 00 00"), 0));
        assertNull(Ccid.parseSlotChange(hex("50"), 0));
        assertNull(Ccid.parseSlotChange(null, 0));
    }

    // CcidSlot: sequence matching over a scripted pipe.

    static final class ScriptedPipe implements CcidSlot.Pipe {
        final ArrayDeque<byte[]> inbound = new ArrayDeque<>();
        final List<byte[]> written = new ArrayList<>();
        @Override public void write(byte[] message) { written.add(message); }
        @Override public byte[] read(int timeoutMs) { byte[] next = inbound.poll(); return next == null ? new byte[0] : next; }
    }

    @Test public void powerOnReturnsTheAtr() throws Exception {
        ScriptedPipe pipe = new ScriptedPipe();
        pipe.inbound.add(reply(Ccid.DATA_BLOCK, 0, 0, 0x00, hex("3B8F8001804F0CA0000003060300030000000068")));
        assertArrayEquals(hex("3B8F8001804F0CA0000003060300030000000068"), new CcidSlot(pipe, 0).powerOn());
        assertArrayEquals(Ccid.iccPowerOn(0, 0), pipe.written.get(0));
    }

    @Test public void sequenceNumbersAdvanceAndWrap() throws Exception {
        ScriptedPipe pipe = new ScriptedPipe();
        CcidSlot slot = new CcidSlot(pipe, 0);
        for (int i = 0; i < 258; i++) {
            pipe.inbound.add(reply(Ccid.DATA_BLOCK, 0, i & 0xFF, 0x00, hex("9000")));
            slot.transmit(hex("00A40000"));
        }
        assertEquals(1, pipe.written.get(257)[6]);
    }

    @Test public void skipsStaleAndTimeExtensionReplies() throws Exception {
        ScriptedPipe pipe = new ScriptedPipe();
        CcidSlot slot = new CcidSlot(pipe, 0);
        pipe.inbound.add(reply(Ccid.DATA_BLOCK, 0, 9, 0x00, hex("AAAA")));
        pipe.inbound.add(reply(Ccid.DATA_BLOCK, 0, 0, 0x80, new byte[0]));
        pipe.inbound.add(reply(Ccid.DATA_BLOCK, 0, 0, 0x00, hex("6A81")));
        assertArrayEquals(hex("6A81"), slot.transmit(hex("00A40000")));
    }

    @Test public void joinsAReplySplitAcrossTransfers() throws Exception {
        ScriptedPipe pipe = new ScriptedPipe();
        byte[] data = new byte[100];
        Arrays.fill(data, (byte) 0x5A);
        byte[] whole = reply(Ccid.DATA_BLOCK, 0, 0, 0x00, data);
        pipe.inbound.add(Arrays.copyOfRange(whole, 0, 64));
        pipe.inbound.add(Arrays.copyOfRange(whole, 64, whole.length));
        assertArrayEquals(data, new CcidSlot(pipe, 0).transmit(hex("00B00000")));
        ScriptedPipe splitHeader = new ScriptedPipe();
        splitHeader.inbound.add(Arrays.copyOfRange(whole, 0, 4));
        splitHeader.inbound.add(Arrays.copyOfRange(whole, 4, whole.length));
        assertArrayEquals(data, new CcidSlot(splitHeader, 0).transmit(hex("00B00000")));
    }

    @Test public void timeoutAndAbsentCardAreDistinct() {
        ScriptedPipe silent = new ScriptedPipe();
        IOException timeout = assertThrows(IOException.class, () -> new CcidSlot(silent, 0).transmit(hex("00A40000")));
        assertFalse(timeout instanceof CcidSlot.NoCardException);
        ScriptedPipe absent = new ScriptedPipe();
        absent.inbound.add(reply(Ccid.DATA_BLOCK, 0, 0, 0x42, new byte[0]));
        assertThrows(CcidSlot.NoCardException.class, () -> new CcidSlot(absent, 0).transmit(hex("00A40000")));
    }

    @Test public void slotStatusReportsPresence() throws Exception {
        ScriptedPipe pipe = new ScriptedPipe();
        CcidSlot slot = new CcidSlot(pipe, 0);
        pipe.inbound.add(reply(Ccid.SLOT_STATUS, 0, 0, 0x01, new byte[0]));
        pipe.inbound.add(reply(Ccid.SLOT_STATUS, 0, 1, 0x02, new byte[0]));
        assertTrue(slot.present());
        assertFalse(slot.present());
    }

    @Test public void escapeReturnsItsPayload() throws Exception {
        ScriptedPipe pipe = new ScriptedPipe();
        pipe.inbound.add(reply(Ccid.ESCAPE_RESPONSE, 0, 0, 0x00, hex("E1 00 00 00 03 312E33")));
        byte[] answer = new CcidSlot(pipe, 0).escape(ReaderModel.FIRMWARE_ESCAPE);
        assertNotNull(answer);
        assertEquals("1.3", ReaderModel.firmware(answer));
    }
}
