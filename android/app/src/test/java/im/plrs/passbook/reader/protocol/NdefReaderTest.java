package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Base64;
import org.json.JSONArray;
import org.junit.Test;

public class NdefReaderTest {
    @Test public void compactRecordsUseTheSameType2FramesAsTheWebReader() throws Exception {
        Path root = Paths.get("").toAbsolutePath();
        while (root != null && !Files.exists(root.resolve("test/vectors/tag-record-read.json"))) root = root.getParent();
        assertNotNull(root);
        JSONArray vectors = new JSONArray(new String(Files.readAllBytes(root.resolve("test/vectors/tag-record-read.json")), StandardCharsets.UTF_8));
        int tested = 0;
        for (int i = 0; i < vectors.length(); i++) {
            var vector = vectors.getJSONObject(i);
            if (!vector.getString("location").equals("type2")) continue;
            byte[] message = CcidTest.hex(vector.getString("hex"));
            String name = vector.getString("name");
            var capture = Type2Capture.read(message);
            assertEquals(name, vector.getString("state"), capture.state());
            if (vector.has("payload"))
                assertArrayEquals(name, CcidTest.hex(vector.getString("payload")), Base64.getUrlDecoder().decode(capture.bytes()));
            else assertNull(name, capture.bytes());
            if (name.equals("chunked URI")) {
                assertThrows(IOException.class, () -> NdefReader.readType2(type2(message)));
            } else {
                var read = NdefReader.readType2(type2(message));
                assertEquals(name, "https://passbook.mobile/t/abcdefghijklmnopqrstuv", read.value());
                assertEquals(name, capture, read.capture());
            }
            if (name.equals("record 1")) {
                var channel = type2(message);
                assertThrows(IOException.class, () -> NdefReader.readType2(command -> {
                    if (command[1] >= 16) throw new IOException("lost after URI");
                    return channel.exchange(command);
                }));
                assertEquals(capture, NdefReader.readType2(channel).capture());
            }
            tested++;
        }
        assertTrue(tested >= 12);
    }

    private static final byte[] OK = {(byte) 0x90, 0};

    private static byte[] ascii(String value) { return value.getBytes(StandardCharsets.US_ASCII); }
    private static byte[] shortRecord(int header, String type, byte[] payload) {
        return BerTlv.concat(new byte[] {(byte) header, (byte) type.length(), (byte) payload.length}, ascii(type), payload);
    }
    private static byte[] uriRecord(int code, String rest) {
        return shortRecord(0xd1, "U", BerTlv.concat(new byte[] {(byte) code}, ascii(rest)));
    }
    private static byte[] textRecord(String text) {
        return shortRecord(0xd1, "T", BerTlv.concat(new byte[] {2, 'e', 'n'}, ascii(text)));
    }

    /** NTAG-style memory: CC at page 3, one NDEF TLV from page 4. */
    private static VasReader.Channel type2(byte[] message) {
        byte[] memory = new byte[16 + 496];
        System.arraycopy(new byte[] {(byte) 0xe1, 0x10, 0x3e, 0}, 0, memory, 12, 4);
        byte[] tlv = BerTlv.concat(new byte[] {0, 3, (byte) message.length}, message, new byte[] {(byte) 0xfe});
        System.arraycopy(tlv, 0, memory, 16, tlv.length);
        return command -> {
            int offset = (command[1] & 255) * 4;
            if (command[0] != 0x30 || offset + 16 > memory.length) throw new IOException("NAK");
            return Arrays.copyOfRange(memory, offset, offset + 16);
        };
    }

    /** Type 4 tag: answers by command; selectApp is the status to the application SELECT. */
    private static VasReader.Channel type4(byte[] message, int mle, byte[] selectApp) {
        byte[] file = BerTlv.concat(new byte[] {(byte) (message.length >> 8), (byte) message.length}, message);
        byte[] cc = {0, 15, 0x20, (byte) (mle >> 8), (byte) mle, 0, (byte) 0xff, 4, 6, (byte) 0xe1, 4, 0x08, 0, 0, (byte) 0xff};
        boolean[] ccSelected = {false};
        return command -> {
            int instruction = command[1] & 255;
            if (instruction == 0xa4) {
                if (command[2] == 4) return selectApp;
                ccSelected[0] = command[5] == (byte) 0xe1 && command[6] == 3;
                return OK;
            }
            assertEquals(0xb0, instruction);
            int offset = (command[2] & 255) << 8 | (command[3] & 255), length = command[4] & 255;
            assertTrue("Le within MLe", length <= Math.max(mle, 15));
            byte[] source = ccSelected[0] ? cc : file;
            return BerTlv.concat(Arrays.copyOfRange(source, offset, Math.min(source.length, offset + length)), OK);
        };
    }

    @Test public void readsType2UriWithPrefixCode() throws Exception {
        NdefReader.Ndef ndef = NdefReader.readType2(type2(uriRecord(4, "example.com/t?x=1")));
        assertEquals(new NdefReader.Ndef("U", "https://example.com/t?x=1"), ndef);
    }

    @Test public void readsType2TextAndSkipsLockControlTlvs() throws Exception {
        NdefReader.Ndef ndef = NdefReader.readType2(type2(textRecord("badge 42")));
        assertEquals(new NdefReader.Ndef("T", "badge 42"), ndef);
    }

    @Test public void type2WithoutCapabilityContainerIsPlainTag() throws Exception {
        assertNull(NdefReader.readType2(command -> new byte[16]));
        assertThrows(IOException.class, () -> NdefReader.readType2(command -> { throw new IOException("lost"); }));
    }

    @Test public void type2ReadsNeverAddressPagesPast255() throws Exception {
        byte[] memory = new byte[1024];
        System.arraycopy(new byte[] {(byte) 0xe1, 0x10, (byte) 0xff, 0}, 0, memory, 12, 4);
        System.arraycopy(new byte[] {3, (byte) 0xff, 0x03, (byte) 0xf0}, 0, memory, 16, 4);
        int[] reads = {0};
        assertThrows(IOException.class, () -> NdefReader.readType2(command -> {
            reads[0]++;
            int offset = (command[1] & 255) * 4;
            return Arrays.copyOfRange(memory, offset, offset + 16);
        }));
        assertTrue("reads " + reads[0], reads[0] <= 1 + 252 / 4);
    }

    @Test public void readsType4UriAcrossChunks() throws Exception {
        byte[] message = uriRecord(3, "example.com/a/" + "x".repeat(60));
        NdefReader.Ndef ndef = NdefReader.readType4(type4(message, 16, OK));
        assertEquals(new NdefReader.Ndef("U", "http://example.com/a/" + "x".repeat(60)), ndef);
    }

    @Test public void type4DynamicPassProofMustFitInOneResponse() throws Exception {
        for (String query : new String[] {"p=" + "a".repeat(32), "m=" + "b".repeat(16),
                "x=1&p=" + "a".repeat(32) + "&m=" + "b".repeat(16)}) {
            String uri = "passbook.mobile/t/pass123?" + query;
            byte[] message = uriRecord(4, uri);
            assertThrows(IOException.class, () -> NdefReader.readType4(type4(message, 16, OK)));
            assertEquals("https://" + uri, NdefReader.readType4(type4(message, 255, OK)).value());
        }
        for (String uri : new String[] {"example.com/other?p=" + "x".repeat(60),
                "example.com/t/pass123?other=" + "x".repeat(60),
                "example.com/t/pass123/extra?m=" + "x".repeat(60)}) {
            assertEquals("https://" + uri, NdefReader.readType4(type4(uriRecord(4, uri), 16, OK)).value());
        }
    }

    @Test public void neverReturnsEvidenceMixedAcrossDynamicResponses() throws Exception {
        byte[] message = uriRecord(4, "passbook.mobile/t/pass123?p=" + "a".repeat(32) + "&m=" + "b".repeat(16));
        VasReader.Channel tag = type4(message, 32, OK);
        int[] reads = {0};
        assertThrows(IOException.class, () -> NdefReader.readType4(command -> {
            byte[] response = tag.exchange(command);
            int offset = (command[2] & 255) << 8 | (command[3] & 255);
            if ((command[1] & 255) == 0xb0 && offset >= 2 && ++reads[0] > 1)
                response[0] = response[0] == 'a' ? (byte) 'b' : (byte) 'a';
            return response;
        }));
        assertTrue(reads[0] > 1);
    }

    @Test public void readsType4Text() throws Exception {
        assertEquals(new NdefReader.Ndef("T", "hello"), NdefReader.readType4(type4(textRecord("hello"), 255, OK)));
    }

    @Test public void partialReadsCannotBecomePlainTags() {
        assertThrows(IOException.class, () -> NdefReader.readType4(command -> new byte[] {(byte) 0x90}));
        assertThrows(IOException.class, () -> NdefReader.readType2(command -> new byte[15]));
        assertThrows(IOException.class, () -> NdefReader.readType4(type4(new byte[] {(byte) 0xd1, 1, 12}, 255, OK)));
    }

    @Test public void type4WithoutNdefApplicationIsPlainTag() throws Exception {
        assertNull(NdefReader.readType4(type4(uriRecord(0, "x"), 255, new byte[] {0x6a, (byte) 0x82})));
    }

    @Test public void vasSelectOn6a82FallsThroughToTagRead() throws Exception {
        VasReader.ReadException failure = assertThrows(VasReader.ReadException.class,
            () -> new VasReader().read(command -> new byte[] {0x6a, (byte) 0x82}, java.util.List.of("pass.example")));
        assertTrue(NdefReader.fallsThroughToTag(failure.code));
        assertFalse(NdefReader.fallsThroughToTag("AUTHENTICATION_REQUIRED"));
        assertFalse(NdefReader.fallsThroughToTag("PASS_NOT_FOUND"));
    }

    private static byte[] longUri(int length) {
        byte[] payload = BerTlv.concat(new byte[] {0}, ascii("a".repeat(length)));
        return BerTlv.concat(new byte[] {(byte) 0xc1, 1, 0, 0, (byte) (payload.length >> 8), (byte) payload.length}, ascii("U"), payload);
    }

    @Test public void valuesOver1024BytesAreNotReported() {
        assertNull(NdefReader.parse(longUri(1025)));
        assertEquals(1024, NdefReader.parse(longUri(1024)).value().length());
    }

    @Test public void messagesOver1280BytesAreNotRead() throws Exception {
        assertThrows(IOException.class, () -> NdefReader.readType4(type4(new byte[1281], 1300, OK)));
    }

    @Test public void valuesWithControlCharactersAreNotReported() {
        for (String bad : new String[] {"a\u0000b", "a\nb", "a\u007fb", "a\u0085b", "a\u009fb", "a\u2028b", "a\u2029b"}) {
            byte[] text = BerTlv.concat(new byte[] {2, 'e', 'n'}, bad.getBytes(StandardCharsets.UTF_8));
            assertNull(bad, NdefReader.parse(shortRecord(0xd1, "T", text)));
            byte[] uri = BerTlv.concat(new byte[] {0}, bad.getBytes(StandardCharsets.UTF_8));
            assertNull(bad, NdefReader.parse(shortRecord(0xd1, "U", uri)));
        }
        assertEquals(new NdefReader.Ndef("T", "caf\u00e9 \u00a0ok"), NdefReader.parse(shortRecord(0xd1, "T",
            BerTlv.concat(new byte[] {2, 'e', 'n'}, "caf\u00e9 \u00a0ok".getBytes(StandardCharsets.UTF_8)))));
    }

    @Test public void type4RefusesAnMleBelow15() throws Exception {
        assertThrows(IOException.class, () -> NdefReader.readType4(type4(uriRecord(3, "example.com"), 14, OK)));
        assertNotNull(NdefReader.readType4(type4(uriRecord(3, "example.com"), 15, OK)));
    }

    @Test public void aSlowTagEndsTheReadAtTheDeadline() {
        long[] now = {0};
        byte[] message = uriRecord(3, "example.com/a/" + "x".repeat(60));
        VasReader.Channel slow = type4(message, 16, OK);
        assertThrows(IOException.class, () -> NdefReader.readType4(command -> {
            now[0] += 800_000_000L;
            return slow.exchange(command);
        }, () -> now[0]));
        now[0] = 0;
        assertThrows(IOException.class, () -> NdefReader.readType2(command -> {
            now[0] += 800_000_000L;
            return type2(uriRecord(4, "example.com/t?x=1")).exchange(command);
        }, () -> now[0]));
    }

    @Test public void aPromptTagReadsUnderTheDeadline() throws Exception {
        long[] now = {0};
        assertNotNull(NdefReader.readType4(type4(uriRecord(3, "example.com"), 16, OK), () -> now[0]));
    }

    @Test public void requiresTheFirstRecordToBeUsable() {
        byte[] other = shortRecord(0x91, "x", new byte[] {1});
        byte[] payload = BerTlv.concat(new byte[] {0}, ascii("tag"));
        byte[] last = BerTlv.concat(new byte[] {0x41, 1, 0, 0, 0, (byte) payload.length}, ascii("U"), payload);
        assertNull(NdefReader.parse(BerTlv.concat(other, last)));
        last[0] = (byte) 0xc1;
        assertEquals(new NdefReader.Ndef("U", "tag"), NdefReader.parse(last));
        assertNull(NdefReader.parse(new byte[] {(byte) 0xd1, 1}));
        assertNull(NdefReader.parse(new byte[0]));
    }

    @Test public void formatsUidAsLowercaseHex() {
        assertEquals("04a2240bff6e80", NdefReader.hex(new byte[] {4, (byte) 0xa2, 0x24, 0x0b, (byte) 0xff, 0x6e, (byte) 0x80}));
        assertEquals("0801ab00", NdefReader.hex(new byte[] {8, 1, (byte) 0xab, 0}));
    }

    @Test public void flagsOnlyFourByteUidsStartingWith08AsRandom() {
        assertTrue(NdefReader.isRandomUid(new byte[] {8, 1, 2, 3}));
        assertFalse(NdefReader.isRandomUid(new byte[] {4, 1, 2, 3}));
        assertFalse(NdefReader.isRandomUid(new byte[] {8, 1, 2, 3, 4, 5, 6}));
        assertFalse(NdefReader.isRandomUid(new byte[] {8}));
    }

    @Test public void reportsOnlyContractUidLengths() {
        assertTrue(NdefReader.uidReportable(new byte[4]));
        assertTrue(NdefReader.uidReportable(new byte[7]));
        assertTrue(NdefReader.uidReportable(new byte[10]));
        assertTrue(NdefReader.uidReportable(new byte[8])); // FeliCa IDm, ISO 15693 UID
        assertFalse(NdefReader.uidReportable(new byte[5]));
        assertFalse(NdefReader.uidReportable(new byte[0]));
        assertFalse(NdefReader.uidReportable(null));
    }

    @Test public void namesTechForContract() {
        assertEquals("isodep", NdefReader.techName(true, true, false));
        assertEquals("a", NdefReader.techName(false, true, false));
        assertEquals("b", NdefReader.techName(false, false, true));
        assertEquals("unknown", NdefReader.techName(false, false, false));
    }

    @Test public void decidesTagAccess() {
        assertNull(NdefReader.tagAccess(true, false, true, false, 4));
        assertNull(NdefReader.tagAccess(false, true, false, false, 8)); // dual tech still reads
        assertNull(NdefReader.tagAccess(true, false, true, false, 8));
        assertNull(NdefReader.tagAccess(true, false, false, true, 7));
        assertEquals("UNSUPPORTED_TAG", NdefReader.tagAccess(true, false, false, false, 8)); // FeliCa, ISO 15693
        assertEquals("IGNORE", NdefReader.tagAccess(false, false, false, false, 8)); // pass mode stays silent
        assertEquals("UNSUPPORTED_TAG", NdefReader.tagAccess(true, false, false, true, 8));
    }
}
