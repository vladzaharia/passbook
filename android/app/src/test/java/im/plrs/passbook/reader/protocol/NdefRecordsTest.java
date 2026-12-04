package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class NdefRecordsTest {
    private static NdefRecords.Parsed parse(String type, String value) { return NdefRecords.parse(List.of(new NdefRecords.Item(type, value))); }

    @Test public void uriIsAbbreviatedWithTheLongestPrefix() {
        NdefRecords.Record r = parse("U", "https://www.example.com/a").records().get(0);
        assertEquals(0x01, r.tnf());
        assertArrayEquals(new byte[] {0x55}, r.type());
        assertEquals(2, r.payload()[0]); // https://www.
        assertEquals("example.com/a", new String(r.payload(), 1, r.payload().length - 1));
        assertEquals(0, parse("U", "gopher://x").records().get(0).payload()[0]);
    }

    @Test public void messageBytesForASingleUri() {
        byte[] message = NdefRecords.encode(parse("U", "https://a.b").records());
        // MB ME SR TNF 1, type length 1, payload length 4, type U, code 4, "a.b"
        assertArrayEquals(new byte[] {(byte) 0xD1, 1, 4, 0x55, 4, 'a', '.', 'b'}, message);
        assertEquals(message.length, NdefRecords.messageSize(parse("U", "https://a.b").records()));
    }

    @Test public void textRecordIsUtf8WithLanguageEn() {
        NdefRecords.Record r = parse("T", "hé").records().get(0);
        assertArrayEquals(new byte[] {0x02, 'e', 'n', 'h', (byte) 0xC3, (byte) 0xA9}, r.payload());
    }

    @Test public void bRecordIsTnf5WithAnEmptyTypeAndTheDecodedBody() {
        NdefRecords.Record r = parse("B", "AQID").records().get(0);
        assertEquals(5, r.tnf());
        assertEquals(0, r.type().length);
        assertArrayEquals(new byte[] {1, 2, 3}, r.payload());
        byte[] message = NdefRecords.encode(List.of(r));
        assertArrayEquals(new byte[] {(byte) 0xD5, 0, 3, 1, 2, 3}, message);
    }

    @Test public void bRecordMustBeCanonicalBase64urlOf1To137Bytes() {
        assertEquals(NdefRecords.Refusal.INVALID, parse("B", "AR").refusal()); // stray low bits
        assertEquals(NdefRecords.Refusal.INVALID, parse("B", "AQ==").refusal()); // padding
        assertEquals(NdefRecords.Refusal.INVALID, parse("B", "AQI+").refusal()); // not the url alphabet
        assertEquals(NdefRecords.Refusal.INVALID, parse("B", "A").refusal());
        assertEquals(137, parse("B", "A".repeat(183)).records().get(0).payload().length);
        assertEquals(NdefRecords.Refusal.INVALID, parse("B", "A".repeat(184)).refusal()); // 138 bytes
    }

    @Test public void aRecordPayloadOver1024BytesIsRefusedNeverTruncated() {
        assertEquals(1024, parse("T", "a".repeat(1021)).records().get(0).payload().length);
        assertEquals(NdefRecords.Refusal.TOO_LARGE, parse("T", "a".repeat(1022)).refusal());
        assertEquals(NdefRecords.Refusal.TOO_LARGE, parse("U", "x".repeat(1024)).refusal()); // 1 code byte + 1024
        assertEquals(1024, parse("U", "x".repeat(1023)).records().get(0).payload().length);
        // a multi-byte character counts in bytes
        assertEquals(NdefRecords.Refusal.TOO_LARGE, parse("T", "é".repeat(512)).refusal());
    }

    @Test public void oneBadItemRefusesTheWholeWrite() {
        assertEquals(NdefRecords.Refusal.INVALID, NdefRecords.parse(List.of(new NdefRecords.Item("U", "https://a.b"), new NdefRecords.Item("X", "v"))).refusal());
        assertEquals(NdefRecords.Refusal.INVALID, parse("U", "").refusal());
        assertEquals(NdefRecords.Refusal.INVALID, parse("U", "a".repeat(1025)).refusal());
        assertEquals(NdefRecords.Refusal.INVALID, NdefRecords.parse(List.of()).refusal());
        assertEquals(NdefRecords.Refusal.INVALID, NdefRecords.parse(null).refusal());
    }

    @Test public void atMostFourRecordsWithMessageBeginAndEndFlags() {
        List<NdefRecords.Item> items = new ArrayList<>();
        for (int i = 0; i < 4; i++) items.add(new NdefRecords.Item("T", "r" + i));
        NdefRecords.Parsed four = NdefRecords.parse(items);
        byte[] message = NdefRecords.encode(four.records());
        assertEquals(0x91, message[0] & 0xFF); // MB, SR, well-known
        assertEquals(0x51, message[message.length - 9] & 0xFF); // ME, SR
        items.add(new NdefRecords.Item("T", "r4"));
        assertEquals(NdefRecords.Refusal.INVALID, NdefRecords.parse(items).refusal());
    }

    @Test public void aLongPayloadUsesTheFourByteLength() {
        byte[] message = NdefRecords.encode(parse("T", "a".repeat(300)).records());
        assertEquals(0xC1, message[0] & 0xFF); // MB, ME, well-known; no SR
        assertEquals(303, ((message[3] & 0xFF) << 8) | (message[4] & 0xFF));
        assertEquals(1 + 1 + 4 + 1 + 303, message.length);
    }
}
