package im.plrs.passbook.reader.protocol;

import java.io.IOException;

/**
 * USB CCID message framing for one slot: the bulk messages the readers need (power on and off, slot status, XfrBlock,
 * escape) and the replies and slot-change interrupts they give back. Pure. Every message is a 10-byte header
 * (type, dwLength little-endian, slot, seq, three type-specific bytes) followed by {@code dwLength} data bytes.
 * Payload bytes (ATR, APDUs, responses, escapes) are never logged.
 */
public final class Ccid {
    public static final int HEADER = 10;
    public static final int ICC_POWER_ON = 0x62, ICC_POWER_OFF = 0x63, GET_SLOT_STATUS = 0x65, XFR_BLOCK = 0x6F, ESCAPE = 0x6B;
    public static final int DATA_BLOCK = 0x80, SLOT_STATUS = 0x81, ESCAPE_RESPONSE = 0x83;
    public static final int NOTIFY_SLOT_CHANGE = 0x50;
    /** bmICCStatus: 0 present and active, 1 present and inactive, 2 no card. */
    public static final int ICC_ACTIVE = 0, ICC_INACTIVE = 1, ICC_ABSENT = 2;
    /** bmCommandStatus: 0 processed, 1 failed, 2 time extension requested. */
    public static final int CMD_OK = 0, CMD_FAILED = 1, CMD_TIME_EXTENSION = 2;
    /** Largest dwLength accepted; the readers' dwMaxCCIDMessageLength is far below it. */
    public static final int MAX_DATA = 65_536;

    private Ccid() {}

    /** One reply. {@code status} is bStatus, {@code error} is bError (valid when the command failed). */
    public record Response(int type, int slot, int seq, int status, int error, byte[] data) {
        public int iccStatus() { return status & 0x03; }
        public int commandStatus() { return (status >> 6) & 0x03; }
    }

    /** A decoded NotifySlotChange for one slot. */
    public record SlotChange(boolean present, boolean changed) {}

    private static byte[] message(int type, int slot, int seq, byte[] data) {
        byte[] out = new byte[HEADER + data.length];
        out[0] = (byte) type;
        out[1] = (byte) data.length; out[2] = (byte) (data.length >> 8); out[3] = (byte) (data.length >> 16); out[4] = (byte) (data.length >> 24);
        out[5] = (byte) slot; out[6] = (byte) seq;
        System.arraycopy(data, 0, out, HEADER, data.length);
        return out;
    }

    /** PC_to_RDR_IccPowerOn, automatic voltage selection. */
    public static byte[] iccPowerOn(int slot, int seq) { return message(ICC_POWER_ON, slot, seq, new byte[0]); }
    public static byte[] iccPowerOff(int slot, int seq) { return message(ICC_POWER_OFF, slot, seq, new byte[0]); }
    public static byte[] getSlotStatus(int slot, int seq) { return message(GET_SLOT_STATUS, slot, seq, new byte[0]); }
    /** PC_to_RDR_XfrBlock: bBWI 0, wLevelParameter 0 (the whole APDU in one message). */
    public static byte[] xfrBlock(int slot, int seq, byte[] apdu) { return message(XFR_BLOCK, slot, seq, apdu); }
    public static byte[] escape(int slot, int seq, byte[] command) { return message(ESCAPE, slot, seq, command); }

    /** The whole message length once {@code header} (at least 10 bytes) is known; -1 when short or out of range. */
    public static int totalLength(byte[] header) {
        if (header.length < HEADER) return -1;
        long length = (header[1] & 0xFFL) | (header[2] & 0xFFL) << 8 | (header[3] & 0xFFL) << 16 | (header[4] & 0xFFL) << 24;
        return length > MAX_DATA ? -1 : HEADER + (int) length;
    }

    /** Decodes one complete reply; rejects a short message, a length that disagrees with the bytes, or an unknown reply type. */
    public static Response parse(byte[] message) throws IOException {
        int total = totalLength(message);
        if (total < 0 || total != message.length) throw new IOException("CCID length");
        int type = message[0] & 0xFF;
        if (type != DATA_BLOCK && type != SLOT_STATUS && type != ESCAPE_RESPONSE) throw new IOException("CCID type");
        byte[] data = new byte[total - HEADER];
        System.arraycopy(message, HEADER, data, 0, data.length);
        return new Response(type, message[5] & 0xFF, message[6] & 0xFF, message[7] & 0xFF, message[8] & 0xFF, data);
    }

    /** The interrupt-IN message, or null when it is not a slot-change message (a hardware error {@code 51}, or garbage). */
    public static SlotChange parseSlotChange(byte[] interrupt, int slot) {
        int index = 1 + slot / 4;
        if (interrupt == null || interrupt.length <= index || (interrupt[0] & 0xFF) != NOTIFY_SLOT_CHANGE) return null;
        int bits = (interrupt[index] & 0xFF) >> (2 * (slot % 4));
        return new SlotChange((bits & 1) != 0, (bits & 2) != 0);
    }
}
