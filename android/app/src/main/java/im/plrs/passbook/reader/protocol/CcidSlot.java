package im.plrs.passbook.reader.protocol;

import java.io.ByteArrayOutputStream;
import java.io.IOException;

/**
 * One CCID slot over a bulk pipe: sends a {@link Ccid} message and waits for the reply with the same sequence number,
 * across USB packet boundaries, stale replies and time-extension replies. Pure; the pipe is the only platform seam.
 * Not thread-safe: one caller at a time (the reader's IO thread).
 */
public final class CcidSlot implements ReaderCard.Slot {
    /** Bulk endpoints. {@code read} returns whatever one transfer delivered, or an empty array on timeout. */
    public interface Pipe {
        void write(byte[] message) throws IOException;
        byte[] read(int timeoutMs) throws IOException;
    }

    /** The card is not there (or was lost): distinct from a reader that stopped answering. */
    public static final class NoCardException extends IOException {
        public NoCardException() { super("No card"); }
    }

    static final int POWER_ON_MS = 3_000, XFR_MS = 5_000, STATUS_MS = 1_000;
    /** Replies skipped (stale sequence, time extension) before giving up on one command. */
    private static final int MAX_REPLIES = 24;

    private final Pipe pipe;
    private final int slot;
    private int seq;

    public CcidSlot(Pipe pipe, int slot) { this.pipe = pipe; this.slot = slot; }

    private int next() { return seq++ & 0xFF; }

    private Ccid.Response exchange(byte[] request, int timeoutMs) throws IOException {
        int sent = request[6] & 0xFF;
        pipe.write(request);
        for (int i = 0; i < MAX_REPLIES; i++) {
            Ccid.Response reply = Ccid.parse(readMessage(timeoutMs));
            if (reply.slot() != slot || reply.seq() != sent) continue;
            if (reply.commandStatus() == Ccid.CMD_TIME_EXTENSION) continue;
            return reply;
        }
        throw new IOException("CCID no reply");
    }

    /** One whole message, joined across transfers. */
    private byte[] readMessage(int timeoutMs) throws IOException {
        ByteArrayOutputStream joined = new ByteArrayOutputStream();
        int total = -1;
        for (int chunks = 0; chunks < 1_100; chunks++) {
            byte[] part = pipe.read(timeoutMs);
            if (part == null || part.length == 0) throw new IOException("CCID timeout");
            joined.write(part, 0, part.length);
            byte[] have = joined.toByteArray();
            if (total < 0) total = Ccid.totalLength(have);
            if (have.length >= Ccid.HEADER && total < 0) throw new IOException("CCID length");
            if (total >= 0 && have.length >= total) return have;
        }
        throw new IOException("CCID oversize");
    }

    private static void requireOk(Ccid.Response reply) throws IOException {
        if (reply.iccStatus() == Ccid.ICC_ABSENT) throw new NoCardException();
        if (reply.commandStatus() != Ccid.CMD_OK) throw new IOException("CCID failed");
    }

    @Override public byte[] powerOn() throws IOException {
        Ccid.Response reply = exchange(Ccid.iccPowerOn(slot, next()), POWER_ON_MS);
        requireOk(reply);
        return reply.data();
    }

    @Override public void powerOff() throws IOException { exchange(Ccid.iccPowerOff(slot, next()), STATUS_MS); }

    /** bmICCStatus: {@link Ccid#ICC_ACTIVE}, {@link Ccid#ICC_INACTIVE} or {@link Ccid#ICC_ABSENT}. */
    public int status() throws IOException {
        Ccid.Response reply = exchange(Ccid.getSlotStatus(slot, next()), STATUS_MS);
        if (reply.commandStatus() == Ccid.CMD_FAILED) throw new IOException("CCID failed");
        return reply.iccStatus();
    }

    @Override public boolean present() throws IOException { return status() != Ccid.ICC_ABSENT; }

    @Override public byte[] transmit(byte[] apdu) throws IOException {
        Ccid.Response reply = exchange(Ccid.xfrBlock(slot, next(), apdu), XFR_MS);
        requireOk(reply);
        return reply.data();
    }

    /** Vendor escape (firmware version); the response payload. */
    public byte[] escape(byte[] command) throws IOException {
        Ccid.Response reply = exchange(Ccid.escape(slot, next(), command), STATUS_MS);
        if (reply.commandStatus() != Ccid.CMD_OK) throw new IOException("CCID escape failed");
        return reply.data();
    }
}
