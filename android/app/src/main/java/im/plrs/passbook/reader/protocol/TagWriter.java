package im.plrs.passbook.reader.protocol;

import im.plrs.passbook.reader.protocol.TagSession.Window;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

/**
 * Basic tag writing on the held tag, the Android twin of iOS {@code TagSessionMachine+Write}. Pure: the tag sits behind
 * {@link TagSession.Link} (Type 2 frames) and {@link NdefPort} (NDEF), the session window behind a {@link Window}
 * supplier. The shell's own chip and page 3 read decide what a frame may do; the page's claim is never used.
 * Frames, responses and records are never logged.
 */
public final class TagWriter {
    public enum Outcome { DONE, REFUSED, LOST, EXPIRED, GONE }

    /** Responses so far, and how the run ended. */
    public record CommandResult(List<String> responses, Outcome outcome) {}

    private static final int ACK = 0x0A;

    private TagWriter() {}

    /** DESFire {@code GetVersion}, wrapped: answered by the NXP DESFire family, ignored (error status) by other Type 4 tags. */
    private static final byte[] GET_VERSION = {(byte) 0x90, 0x60, 0, 0, 0};

    /**
     * True when a Basic write must be refused: the tag answers {@code GetVersion} with vendor 04 (NTAG 424 DNA and every
     * DESFire type, which can hold an SDM NDEF app), or the probe throws or times out (fail closed: a lost tag fails the
     * write anyway). Only called for an ISO 7816 tag; Type 2 tags have no {@link TagSession.Link}.
     */
    public static boolean isSecureTier(TagSession.Link link) {
        try {
            return isSecureVersion(link.exchange(GET_VERSION));
        } catch (IOException | RuntimeException unreachable) {
            return true;
        }
    }

    /** An ISO 7816 tag whose probe link never opened (connect threw) cannot be shown Basic, so it is refused. */
    public static boolean refusesBasicWrite(TagSession.Link link, String tech, String type) {
        if (link != null) return isSecureTier(link);
        return "isodep".equals(tech) || "type4".equals(type);
    }

    static boolean isSecureVersion(byte[] answer) {
        return ApduAllowList.probe(ApduAllowList.Gate.fresh(), answer == null ? "" : ApduAllowList.hex(answer)).secure();
    }

    /**
     * {@code tagCommand}: reads page 3 itself, then sends the frames in order. Each passes the {@code write} allow-list
     * for the chip the shell named; permanent-lock frames are refused (lock is never granted). Page 3 is one-time
     * programmable, so the format frame goes out only while page 3 read as zeros. A one-byte answer other than ACK
     * is a NAK and stops the run, as the last response.
     */
    public static CommandResult command(TagSession.Link link, String chip, List<String> frames, Supplier<Window> window) {
        return command(link, chip, frames, window, TagLock.NONE);
    }

    /** As above; {@code lock} is the level a verified hold allows ({@link TagLock#NONE} otherwise). */
    public static CommandResult command(TagSession.Link link, String chip, List<String> frames, Supplier<Window> window, TagLock lock) {
        List<String> responses = new ArrayList<>();
        int[] page3;
        Integer ccSize;
        try {
            byte[] page = link.exchange(new byte[] {0x30, 0x03});
            if (page == null || page.length < 4) return new CommandResult(responses, Outcome.REFUSED);
            page3 = new int[] {page[0] & 255, page[1] & 255, page[2] & 255, page[3] & 255};
            ccSize = page3[0] == 0xE1 ? page3[2] : null;
        } catch (IOException | RuntimeException lost) {
            return new CommandResult(responses, Outcome.LOST);
        }
        for (String frame : frames) {
            Outcome stopped = stop(window.get());
            if (stopped != null) return new CommandResult(responses, stopped);
            int[] bytes = ApduAllowList.toBytes(frame);
            if (!ApduAllowList.isType2FrameAllowed(frame, chip, ccSize, lock) || !formatFrameOk(bytes, page3)) {
                return new CommandResult(responses, Outcome.REFUSED);
            }
            byte[] answer;
            try { answer = link.exchange(toByteArray(bytes)); }
            catch (IOException | RuntimeException lost) { return new CommandResult(responses, Outcome.LOST); }
            if (answer == null) answer = new byte[0];
            responses.add(ApduAllowList.hex(answer));
            if (bytes[0] == 0xA2 && bytes[1] == 3 && answer.length == 1 && (answer[0] & 255) == ACK) {
                page3 = new int[] {bytes[2], bytes[3], bytes[4], bytes[5]};
            }
            if (answer.length == 1 && (answer[0] & 255) != ACK) break;
        }
        Outcome stopped = stop(window.get());
        return new CommandResult(responses, stopped == null ? Outcome.DONE : stopped);
    }

    private static Outcome stop(Window window) {
        return window == Window.EXPIRED ? Outcome.EXPIRED : window == Window.GONE ? Outcome.GONE : null;
    }

    private static boolean formatFrameOk(int[] bytes, int[] page3) {
        if (bytes[0] != 0xA2 || bytes[1] != 3) return true;
        return page3[0] == 0 && page3[1] == 0 && page3[2] == 0 && page3[3] == 0;
    }

    private static byte[] toByteArray(int[] bytes) {
        byte[] out = new byte[bytes.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) bytes[i];
        return out;
    }

    // NDEF

    public enum Kind { NDEF, FORMATABLE, NONE }

    /** What the tag says about itself once connected. {@code maxSize} is the NDEF message limit, -1 when unknown (a blank tag to format). */
    public record Info(Kind kind, boolean writable, int maxSize) {}

    /** The platform NDEF API on the held tag. Blocking; a lost tag throws {@link IOException}. */
    public interface NdefPort {
        Info open() throws IOException;
        void write(byte[] message) throws IOException;
        /** {@code Ndef.makeReadOnly}. */
        void lock() throws IOException;
        /** The first Text or URI record read back from the tag; null when it has none. */
        NdefReader.Ndef readBack() throws IOException;
    }

    /** The platform refused the message (not a lost tag). */
    public static final class Unsupported extends IOException {
        public Unsupported() { super("unsupported"); }
    }

    public enum Verdict { WRITTEN, FAILED, EXPIRED, GONE }

    /** {@code code} is the {@code tagWriteFailed} code when {@code verdict} is FAILED; {@code readBack} on WRITTEN (may be null). */
    public record WriteResult(Verdict verdict, String code, NdefReader.Ndef readBack) {
        static WriteResult failed(String code) { return new WriteResult(Verdict.FAILED, code, null); }
    }

    /**
     * {@code tagWrite}: opens the tag, checks it is writable and the message fits, writes, locks if asked, reads back.
     * The window is checked again right before the write.
     */
    public static WriteResult write(NdefPort port, List<NdefRecords.Record> records, boolean lock, Supplier<Window> window) {
        try {
            Info info = port.open();
            if (info.kind() == Kind.NONE) return WriteResult.failed("UNSUPPORTED");
            if (!info.writable()) return WriteResult.failed("TAG_READ_ONLY");
            byte[] message = NdefRecords.encode(records);
            if (info.maxSize() >= 0 && message.length > info.maxSize()) return WriteResult.failed("TAG_TOO_SMALL");
            Window now = window.get();
            if (now != Window.OPEN) return new WriteResult(now == Window.EXPIRED ? Verdict.EXPIRED : Verdict.GONE, null, null);
            port.write(message);
            if (lock) port.lock();
            NdefReader.Ndef back = port.readBack();
            return new WriteResult(Verdict.WRITTEN, null, back);
        } catch (Unsupported refused) {
            return WriteResult.failed("UNSUPPORTED");
        } catch (IOException | RuntimeException lost) {
            return WriteResult.failed("TAG_LOST");
        }
    }
}
