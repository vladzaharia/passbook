package im.plrs.passbook.reader.protocol;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** Reads the first URI or Text record of a Type 2 or Type 4 NDEF tag. Pure: the caller supplies the channel. */
public final class NdefReader {
    public record Ndef(String type, String value, Type2Capture capture) {
        public Ndef(String type, String value) { this(type, value, null); }
    }
    /** A read tag. {@code type}, {@code chip}, {@code ndefWritable}, {@code capacity} and {@code locked} are what the reader could tell; null when unknown. */
    public record Tag(String uid, boolean uidRandom, String tech, Ndef ndef, String type, String chip,
                      Boolean ndefWritable, Integer capacity, Boolean locked) {
        public Tag(String uid, boolean uidRandom, String tech, Ndef ndef) { this(uid, uidRandom, tech, ndef, null, null, null, null, null); }
    }

    static final int MAX_VALUE_BYTES = 1024;
    /** The contract's NDEF value limit; a message is refused above it. */
    private static final int MAX_MESSAGE = MAX_VALUE_BYTES + 256;
    /** A hostile tag that answers slowly or in small pieces ends the read after this long. */
    static final long READ_DEADLINE_MS = 1500;
    /** A Type 4 tag whose MLe is below this cannot be read in sensible chunks. */
    static final int MIN_MLE = 15;
    private static final byte[] NDEF_AID = {(byte) 0xd2, 0x76, 0, 0, (byte) 0x85, 1, 1};
    private static final String[] URI_PREFIX = {"", "http://www.", "https://www.", "http://", "https://", "tel:",
        "mailto:", "ftp://anonymous:anonymous@", "ftp://ftp.", "ftps://", "sftp://", "smb://", "nfs://", "ftp://",
        "dav://", "news:", "telnet://", "imap:", "rtsp://", "urn:", "pop:", "sip:", "sips:", "tftp:", "btspp://",
        "btl2cap://", "btgoep://", "tcpobex://", "irdaobex://", "file://", "urn:epc:id:", "urn:epc:tag:",
        "urn:epc:pat:", "urn:epc:raw:", "urn:epc:", "urn:nfc:"};

    private NdefReader() {}

    /** A phone or DESFire RandomID presents 4 bytes starting 0x08; the server refuses it. */
    public static boolean isRandomUid(byte[] uid) { return uid.length == 4 && uid[0] == 0x08; }

    /** The web contract carries UIDs of 4, 7, 8 or 10 bytes; 8 is an ISO 15693 UID or a FeliCa IDm. */
    public static boolean uidReportable(byte[] uid) { return uid != null && (uid.length == 4 || uid.length == 7 || uid.length == 8 || uid.length == 10); }

    /** Contract tech name. MIFARE Classic is NfcA-based, so it reports "a". */
    public static String techName(boolean isoDep, boolean nfcA, boolean nfcB) { return techName(isoDep, nfcA, nfcB, false, false); }

    /** As above with ISO 15693 ({@code v}) and FeliCa ({@code f}). */
    public static String techName(boolean isoDep, boolean nfcA, boolean nfcB, boolean nfcV, boolean nfcF) {
        return isoDep ? "isodep" : nfcA ? "a" : nfcB ? "b" : nfcV ? "v" : nfcF ? "f" : "unknown";
    }

    /**
     * What to do with a tapped tag: null reads it, "IGNORE" drops it silently (a tech that pass mode never polled),
     * "UNSUPPORTED_TAG" reports it. A tag with IsoDep or NfcA reads whatever its ID length.
     */
    public static String tagAccess(boolean tags, boolean isoDep, boolean nfcA, boolean nfcB, int idLength) {
        return tagAccess(tags, isoDep, nfcA, nfcB, false, false, idLength);
    }

    /** As above; an NfcV or NfcF tag reads by its 8-byte ID. */
    public static String tagAccess(boolean tags, boolean isoDep, boolean nfcA, boolean nfcB, boolean nfcV, boolean nfcF, int idLength) {
        boolean idOk = idLength == 4 || idLength == 7 || idLength == 10;
        if (isoDep || nfcA || nfcV || nfcF || (nfcB && idOk)) return null;
        return tags ? "UNSUPPORTED_TAG" : "IGNORE";
    }

    /** NFC Forum tag type of a read, as far as the techs tell; {@code sak} is the NfcA SAK or -1 without NfcA. Null when unknown. */
    public static String tagType(boolean isoDep, int sak, boolean nfcV, boolean nfcF) {
        if (isoDep) return "type4";
        if (sak == 0) return "type2";
        if (sak == 0x08 || sak == 0x18) return "classic";
        return nfcV ? "type5" : nfcF ? "type3" : null;
    }

    public static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(Character.forDigit((value >> 4) & 15, 16)).append(Character.forDigit(value & 15, 16));
        return out.toString();
    }

    /** SELECT answered 6A82 means "not a VAS card": the tag is read as a plain tag instead. */
    public static boolean fallsThroughToTag(String vasCode) { return "UNSUPPORTED_CARD".equals(vasCode); }

    /** Type 4 over IsoDep. Null only for a missing NDEF application or an empty file. */
    public static Ndef readType4(VasReader.Channel channel) throws IOException {
        return readType4(channel, System::nanoTime);
    }

    /** As above; {@code nanos} is the clock, and the whole read must end within {@link #READ_DEADLINE_MS} or it throws. */
    public static Ndef readType4(VasReader.Channel raw, java.util.function.LongSupplier nanos) throws IOException {
        VasReader.Channel channel = timed(raw, nanos);
        byte[] app = channel.exchange(select(0x04, NDEF_AID));
        if (Arrays.equals(app, new byte[] {0x6a, (byte) 0x82})) return null;
        if (!ok(app)) throw new IOException("NDEF application selection failed");
        if (!ok(channel.exchange(select(0x00, new byte[] {(byte) 0xe1, 0x03})))) throw new IOException("Incomplete NDEF");
        byte[] cc = data(channel.exchange(new byte[] {0, (byte) 0xb0, 0, 0, 15}));
        if (cc == null || cc.length < 15 || cc[7] != 4 || cc[8] != 6) throw new IOException("Incomplete NDEF");
        int chunk = ((cc[3] & 255) << 8 | (cc[4] & 255));
        if (chunk < MIN_MLE) throw new IOException("Incomplete NDEF");
        chunk = Math.min(chunk, 255);
        if (!ok(channel.exchange(select(0x00, new byte[] {cc[9], cc[10]})))) throw new IOException("Incomplete NDEF");
        byte[] header = data(channel.exchange(new byte[] {0, (byte) 0xb0, 0, 0, 2}));
        if (header == null || header.length != 2) throw new IOException("Incomplete NDEF");
        int length = (header[0] & 255) << 8 | (header[1] & 255);
        if (length == 0) return null;
        if (length > MAX_MESSAGE) throw new IOException("NDEF too large");
        ByteArrayOutputStream message = new ByteArrayOutputStream(length);
        while (message.size() < length) {
            int offset = 2 + message.size();
            int want = Math.min(chunk, length - message.size());
            byte[] part = data(channel.exchange(new byte[] {0, (byte) 0xb0, (byte) (offset >> 8), (byte) offset, (byte) want}));
            if (part == null || part.length != want) throw new IOException("Incomplete NDEF");
            message.write(part, 0, part.length);
        }
        Ndef record = decoded(message.toByteArray());
        // A mirrored proof may change with each READ BINARY; never return a split proof.
        if (length > chunk && isDynamicPassUri(record)) throw new IOException("Split dynamic NDEF");
        return record;
    }

    private static boolean isDynamicPassUri(Ndef record) {
        if (!record.type().equals("U")) return false;
        String value = record.value();
        int question = value.indexOf('?');
        if (question < 0) return false;
        String path = value.substring(0, question);
        int authority = path.indexOf("://");
        if (authority >= 0) {
            int slash = path.indexOf('/', authority + 3);
            if (slash < 0) return false;
            path = path.substring(slash);
        }
        if (!path.matches("/t/[A-Za-z0-9_-]{1,64}")) return false;
        int fragment = value.indexOf('#', question);
        String query = value.substring(question + 1, fragment < 0 ? value.length() : fragment);
        for (String parameter : query.split("&"))
            if (parameter.startsWith("p=") || parameter.startsWith("m=")) return true;
        return false;
    }

    /** Pages 4..255: the READ page byte wraps beyond that. */
    static final int MAX_TYPE2_AREA = 1008;

    /** Type 2 over NfcA: READ (0x30) returns 16 bytes, four pages. */
    public static Ndef readType2(VasReader.Channel channel) throws IOException {
        return readType2(channel, System::nanoTime);
    }

    /** As above with the clock; see {@link #readType4(VasReader.Channel, java.util.function.LongSupplier)}. */
    public static Ndef readType2(VasReader.Channel raw, java.util.function.LongSupplier nanos) throws IOException {
        VasReader.Channel channel = timed(raw, nanos);
        byte[] cc = page(channel, 3);
        if (cc == null) throw new IOException("Short capability container");
        if ((cc[0] & 255) != 0xe1) return null;
        int area = Math.min((cc[2] & 255) * 8, MAX_TYPE2_AREA);
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        int at = 0;
        while (true) {
            if (!fill(channel, data, at + 1, area)) throw new IOException("Incomplete NDEF");
            int tag = data.toByteArray()[at] & 255;
            if (tag == 0xfe) return null;
            if (tag == 0) { at++; continue; }
            if (!fill(channel, data, at + 4, area)) throw new IOException("Incomplete NDEF");
            byte[] bytes = data.toByteArray();
            int length = bytes[at + 1] & 255;
            int start = at + 2;
            if (length == 0xff) { length = (bytes[at + 2] & 255) << 8 | (bytes[at + 3] & 255); start = at + 4; }
            if (tag != 3) { at = start + length; continue; }
            if (length == 0) return null;
            if (length > MAX_MESSAGE || !fill(channel, data, start + length, area)) throw new IOException("Incomplete NDEF");
            byte[] message = Arrays.copyOfRange(data.toByteArray(), start, start + length);
            Ndef first = decoded(message);
            Type2Capture capture = Type2Capture.read(message);
            if (capture.state().equals("absent") && !Type2Capture.isLink(first)) return first;
            if (capture.state().equals("present") && !Type2Capture.isLink(first))
                capture = new Type2Capture("malformed", null);
            return new Ndef(first.type(), first.value(), capture);
        }
    }

    /** The channel, failing with an IOException once {@link #READ_DEADLINE_MS} has passed since the read began. */
    private static VasReader.Channel timed(VasReader.Channel channel, java.util.function.LongSupplier nanos) {
        long end = nanos.getAsLong() + READ_DEADLINE_MS * 1_000_000L;
        return command -> {
            if (nanos.getAsLong() - end >= 0) throw new IOException("NDEF read deadline");
            return channel.exchange(command);
        };
    }

    private static boolean fill(VasReader.Channel channel, ByteArrayOutputStream data, int size, int area) throws IOException {
        if (size > area) return false;
        while (data.size() < size) {
            byte[] block = page(channel, 4 + data.size() / 4);
            if (block == null) return false;
            data.write(block, 0, block.length);
        }
        return true;
    }

    private static byte[] page(VasReader.Channel channel, int page) throws IOException {
        byte[] block = channel.exchange(new byte[] {0x30, (byte) page});
        return block != null && block.length == 16 ? block : null;
    }

    private static Ndef decoded(byte[] message) throws IOException {
        Ndef record = parse(message);
        if (record == null) throw new IOException("Unusable NDEF record");
        return record;
    }

    /** First record when it is a well-known URI ('U') or Text ('T'); anything else, a value over 1024 bytes or one with a control character is no NDEF. */
    public static Ndef parse(byte[] message) {
        if (message.length == 0) return null;
        int at = 0;
        int header = message[at++] & 255;
        boolean chunked = (header & 0x20) != 0, shortRecord = (header & 0x10) != 0, hasId = (header & 8) != 0;
        if (at >= message.length) return null;
        int typeLength = message[at++] & 255;
        long payloadLength;
        if (shortRecord) {
            if (at >= message.length) return null;
            payloadLength = message[at++] & 255;
        } else {
            if (at + 4 > message.length) return null;
            payloadLength = (message[at] & 255L) << 24 | (message[at + 1] & 255) << 16 | (message[at + 2] & 255) << 8 | (message[at + 3] & 255);
            at += 4;
        }
        int idLength = 0;
        if (hasId) { if (at >= message.length) return null; idLength = message[at++] & 255; }
        if (payloadLength > MAX_MESSAGE || at + typeLength + idLength + payloadLength > message.length) return null;
        byte[] type = Arrays.copyOfRange(message, at, at + typeLength);
        int payloadAt = at + typeLength + idLength;
        byte[] payload = Arrays.copyOfRange(message, payloadAt, payloadAt + (int) payloadLength);
        if (chunked || (header & 0x80) == 0) return null;
        if ((header & 7) == 1 && type.length == 1 && payload.length > 0) {
            return type[0] == 'U' ? uri(payload) : type[0] == 'T' ? text(payload) : null;
        }
        return null;
    }

    private static Ndef uri(byte[] payload) {
        int code = payload[0] & 255;
        if (code >= URI_PREFIX.length) return null;
        return value("U", URI_PREFIX[code] + new String(payload, 1, payload.length - 1, StandardCharsets.UTF_8));
    }

    private static Ndef text(byte[] payload) {
        int language = payload[0] & 63;
        if (1 + language >= payload.length) return null;
        java.nio.charset.Charset charset = (payload[0] & 0x80) != 0 ? StandardCharsets.UTF_16 : StandardCharsets.UTF_8;
        return value("T", new String(payload, 1 + language, payload.length - 1 - language, charset));
    }

    private static Ndef value(String type, String value) {
        if (value.isEmpty() || value.getBytes(StandardCharsets.UTF_8).length > MAX_VALUE_BYTES) return null;
        for (int i = 0; i < value.length(); i++) if (isControl(value.charAt(i))) return null;
        return new Ndef(type, value);
    }

    /** C0, DEL, C1 (what iOS refuses as control characters) and the line and paragraph separators. */
    static boolean isControl(char c) {
        return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c == 0x2028 || c == 0x2029;
    }

    private static byte[] select(int p1, byte[] data) {
        byte[] command = new byte[5 + data.length + (p1 == 4 ? 1 : 0)];
        command[1] = (byte) 0xa4; command[2] = (byte) p1; command[3] = (byte) (p1 == 4 ? 0 : 0x0c); command[4] = (byte) data.length;
        System.arraycopy(data, 0, command, 5, data.length);
        return command;
    }

    private static boolean ok(byte[] response) {
        return response != null && response.length >= 2 && (response[response.length - 2] & 255) == 0x90 && response[response.length - 1] == 0;
    }

    private static byte[] data(byte[] response) {
        return ok(response) ? Arrays.copyOf(response, response.length - 2) : null;
    }
}
