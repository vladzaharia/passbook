package im.plrs.passbook.reader.protocol;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

/**
 * The records of a {@code tagWrite}, as NDEF bytes, checked before the tag is touched. Pure. Same rules as iOS
 * {@code NdefRecords.swift}: 1 to 4 records, a record whose payload is over 1024 bytes is refused, never truncated.
 */
public final class NdefRecords {
    public static final int MAX_RECORD_BYTES = 1024;
    public static final int MAX_RECORDS = 4;
    private static final int MAX_VALUE_CHARS = 1024;
    private static final String[] URI_PREFIX = {"http://www.", "https://www.", "http://", "https://", "tel:", "mailto:",
        "ftp://anonymous:anonymous@", "ftp://ftp.", "ftps://", "sftp://", "smb://", "nfs://", "ftp://", "dav://", "news:",
        "telnet://", "imap:", "rtsp://", "urn:", "pop:", "sip:", "sips:", "tftp:", "btspp://", "btl2cap://", "btgoep://",
        "tcpobex://", "irdaobex://", "file://", "urn:epc:id:", "urn:epc:tag:", "urn:epc:pat:", "urn:epc:raw:", "urn:epc:",
        "urn:nfc:"};

    /** One item of the op's {@code ndef}: {@code type} is U, T or B. */
    public record Item(String type, String value) {}
    public record Record(int tnf, byte[] type, byte[] payload) {}
    public enum Refusal { INVALID, TOO_LARGE }

    /** Records, or the reason the whole write is refused. */
    public record Parsed(List<Record> records, Refusal refusal) {}

    private NdefRecords() {}

    public static Parsed parse(List<Item> items) {
        if (items == null || items.isEmpty() || items.size() > MAX_RECORDS) return new Parsed(null, Refusal.INVALID);
        List<Record> out = new ArrayList<>();
        for (Item item : items) {
            if (item == null || item.type() == null || item.value() == null
                || item.value().isEmpty() || item.value().length() > MAX_VALUE_CHARS) return new Parsed(null, Refusal.INVALID);
            Record record;
            switch (item.type()) {
                case "U" -> record = uri(item.value());
                case "T" -> record = text(item.value());
                case "B" -> {
                    byte[] body = base64url(item.value());
                    if (body == null || body.length < 1 || body.length > 137) return new Parsed(null, Refusal.INVALID);
                    record = new Record(0x05, new byte[0], body);
                }
                default -> { return new Parsed(null, Refusal.INVALID); }
            }
            if (record.payload().length > MAX_RECORD_BYTES) return new Parsed(null, Refusal.TOO_LARGE);
            out.add(record);
        }
        return new Parsed(out, null);
    }

    /** Well-known URI record, longest matching prefix abbreviated. */
    static Record uri(String value) {
        int code = 0, best = 0;
        for (int i = 0; i < URI_PREFIX.length; i++) {
            if (value.startsWith(URI_PREFIX[i]) && URI_PREFIX[i].length() > best) { code = i + 1; best = URI_PREFIX[i].length(); }
        }
        byte[] rest = value.substring(best).getBytes(StandardCharsets.UTF_8);
        byte[] payload = new byte[rest.length + 1];
        payload[0] = (byte) code;
        System.arraycopy(rest, 0, payload, 1, rest.length);
        return new Record(0x01, new byte[] {0x55}, payload);
    }

    /** Well-known Text record, UTF-8, language {@code en}. */
    static Record text(String value) {
        byte[] body = value.getBytes(StandardCharsets.UTF_8);
        byte[] payload = new byte[body.length + 3];
        payload[0] = 0x02; payload[1] = 'e'; payload[2] = 'n';
        System.arraycopy(body, 0, payload, 3, body.length);
        return new Record(0x01, new byte[] {0x54}, payload);
    }

    /** Canonical base64url without padding; anything else is null. */
    static byte[] base64url(String text) {
        if (text.length() % 4 == 1) return null;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (!((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '-' || c == '_')) return null;
        }
        try {
            byte[] data = Base64.getUrlDecoder().decode(text);
            return Base64.getUrlEncoder().withoutPadding().encodeToString(data).equals(text) ? data : null;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    /** Bytes of the encoded NDEF message: header, lengths, type and payload of every record. */
    public static int messageSize(List<Record> records) {
        int size = 0;
        for (Record r : records) size += 2 + (r.payload().length < 256 ? 1 : 4) + r.type().length + r.payload().length;
        return size;
    }

    public static byte[] encode(List<Record> records) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (int i = 0; i < records.size(); i++) {
            Record r = records.get(i);
            int length = r.payload().length;
            boolean shortRecord = length < 256;
            int header = r.tnf() | (i == 0 ? 0x80 : 0) | (i == records.size() - 1 ? 0x40 : 0) | (shortRecord ? 0x10 : 0);
            out.write(header);
            out.write(r.type().length);
            if (shortRecord) out.write(length);
            else { out.write(length >>> 24); out.write(length >>> 16); out.write(length >>> 8); out.write(length); }
            out.write(r.type(), 0, r.type().length);
            out.write(r.payload(), 0, length);
        }
        return out.toByteArray();
    }
}
