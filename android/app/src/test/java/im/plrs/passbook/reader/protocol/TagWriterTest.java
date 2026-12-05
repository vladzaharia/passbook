package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.TagSession.Window;
import im.plrs.passbook.reader.protocol.TagWriter.Outcome;
import im.plrs.passbook.reader.protocol.TagWriter.Verdict;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** {@code tagCommand} runs every shared frame vector through the run; {@code tagWrite} goes write, read-back, done and fails each way. */
public class TagWriterTest {
    private static final String ZERO_PAGE = "00000000";
    private final List<String> sent = new ArrayList<>();
    private String page3 = ZERO_PAGE;
    private byte[] answer = {0x0A};
    private int failAt = -1;
    private Window window = Window.OPEN;
    private final TagSession.Link link = frame -> {
        String hex = ApduAllowList.hex(frame);
        if (hex.equals("3003")) return bytes(page3 + "00000000000000000000000000000000".substring(8));
        if (failAt >= 0 && sent.size() == failAt) throw new IOException("gone");
        sent.add(hex);
        return answer;
    };

    private static byte[] bytes(String hex) {
        int[] values = ApduAllowList.toBytes(hex);
        byte[] out = new byte[values.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) values[i];
        return out;
    }

    private TagWriter.CommandResult run(String chip, String... frames) { return TagWriter.command(link, chip, List.of(frames), () -> window); }

    private static JSONArray vectors() throws Exception {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/reader-allow-list.json"))) dir = dir.getParent();
        return new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/reader-allow-list.json")), StandardCharsets.UTF_8)).getJSONArray("frames");
    }

    @Test public void everySharedFrameVectorIsAcceptedOrRefusedByTheRun() throws Exception {
        JSONArray list = vectors();
        int checked = 0;
        for (int i = 0; i < list.length(); i++) {
            JSONObject v = list.getJSONObject(i);
            if (!"none".equals(v.optString("lock", "none"))) continue; // a lock is never granted to a page: see permanentLockFramesAreRefused
            sent.clear();
            TagWriter.CommandResult result = run(v.getString("chip"), v.getString("frame"));
            if (v.getBoolean("allowed")) {
                assertEquals("frame " + v, Outcome.DONE, result.outcome());
                assertEquals("frame " + v, List.of(v.getString("frame").toUpperCase()), sent);
            } else {
                assertEquals("frame " + v, Outcome.REFUSED, result.outcome());
                assertTrue("frame " + v, sent.isEmpty());
            }
            checked++;
        }
        assertTrue(checked > 10);
    }

    @Test public void permanentLockFramesAreRefused() {
        assertEquals(Outcome.REFUSED, run("ntag213", "A2020000FFFF").outcome());
        assertEquals(Outcome.REFUSED, run("ntag213", "A20300000" + "00F").outcome());
        assertEquals(Outcome.REFUSED, run("ntag213", "A2000000FF00").outcome());
        assertTrue(sent.isEmpty());
    }

    @Test public void userPageWriteIsSentAndAnswered() {
        TagWriter.CommandResult result = run("ntag213", "A20401020304", "A205AABBCCDD");
        assertEquals(Outcome.DONE, result.outcome());
        assertEquals(List.of("0A", "0A"), result.responses());
        assertEquals(List.of("A20401020304", "A205AABBCCDD"), sent);
    }

    @Test public void aRefusedFrameStopsTheRunWithTheResponsesSoFar() {
        TagWriter.CommandResult result = run("ntag213", "A20401020304", "A22801020304", "A20501020304");
        assertEquals(Outcome.REFUSED, result.outcome()); // page 0x28 is the dynamic lock page: not without lock
        assertEquals(List.of("0A"), result.responses());
        assertEquals(1, sent.size());
    }

    @Test public void aNakIsTheLastResponse() {
        answer = new byte[] {0x00};
        TagWriter.CommandResult result = run("ntag213", "A20401020304", "A20501020304");
        assertEquals(Outcome.DONE, result.outcome());
        assertEquals(List.of("00"), result.responses());
        assertEquals(1, sent.size());
    }

    @Test public void formatFrameGoesOutOnlyWhilePage3IsZeroAndOnlyOnce() {
        TagWriter.CommandResult first = run("mf0ul11", "A203E1100600");
        assertEquals(Outcome.DONE, first.outcome());
        sent.clear();
        TagWriter.CommandResult twice = run("mf0ul11", "A203E1100600", "A203E1100600");
        assertEquals(Outcome.REFUSED, twice.outcome());
        assertEquals(List.of("0A"), twice.responses());
        page3 = "E1100600";
        sent.clear();
        assertEquals(Outcome.REFUSED, run("mf0ul11", "A203E1100600").outcome());
        assertTrue(sent.isEmpty());
    }

    @Test public void aLostTagKeepsTheResponsesSoFar() {
        failAt = 1;
        TagWriter.CommandResult result = run("ntag213", "A20401020304", "A20501020304");
        assertEquals(Outcome.LOST, result.outcome());
        assertEquals(List.of("0A"), result.responses());
    }

    @Test public void aLostTagOnThePage3ReadIsLost() {
        TagSession.Link dead = frame -> { throw new IOException("gone"); };
        assertEquals(Outcome.LOST, TagWriter.command(dead, "ntag213", List.of("A20401020304"), () -> Window.OPEN).outcome());
    }

    @Test public void expiryBeforeAFrameSendsNothing() {
        window = Window.EXPIRED;
        TagWriter.CommandResult result = run("ntag213", "A20401020304");
        assertEquals(Outcome.EXPIRED, result.outcome());
        assertTrue(sent.isEmpty());
        assertTrue(result.responses().isEmpty());
    }

    @Test public void expiryBetweenFramesStopsTheRun() {
        List<Window> windows = new ArrayList<>(List.of(Window.OPEN, Window.EXPIRED));
        TagWriter.CommandResult result = TagWriter.command(link, "ntag213", List.of("A20401020304", "A20501020304"), () -> windows.remove(0));
        assertEquals(Outcome.EXPIRED, result.outcome());
        assertEquals(List.of("0A"), result.responses());
    }

    @Test public void endedSessionStopsTheRun() {
        window = Window.GONE;
        assertEquals(Outcome.GONE, run("ntag213", "A20401020304").outcome());
        assertTrue(sent.isEmpty());
    }

    // NDEF

    private static final class FakePort implements TagWriter.NdefPort {
        final List<String> calls = new ArrayList<>();
        TagWriter.Info info = new TagWriter.Info(TagWriter.Kind.NDEF, true, 144);
        IOException failWrite;
        IOException failLock;
        NdefReader.Ndef back = new NdefReader.Ndef("U", "https://passbook.mobile/t/abc");
        byte[] written;
        @Override public TagWriter.Info open() { calls.add("open"); return info; }
        @Override public void write(byte[] message) throws IOException { calls.add("write"); if (failWrite != null) throw failWrite; written = message; }
        @Override public void lock() throws IOException { calls.add("lock"); if (failLock != null) throw failLock; }
        @Override public NdefReader.Ndef readBack() { calls.add("readBack"); return back; }
    }

    private static List<NdefRecords.Record> records() {
        return NdefRecords.parse(List.of(new NdefRecords.Item("U", "https://passbook.mobile/t/abc"))).records();
    }

    @Test public void writesThenReadsBackThenDone() {
        FakePort port = new FakePort();
        TagWriter.WriteResult result = TagWriter.write(port, records(), false, () -> Window.OPEN);
        assertEquals(Verdict.WRITTEN, result.verdict());
        assertEquals(List.of("open", "write", "readBack"), port.calls);
        assertEquals("https://passbook.mobile/t/abc", result.readBack().value());
        assertEquals(NdefRecords.messageSize(records()), port.written.length);
    }

    @Test public void lockComesAfterTheWriteAndBeforeTheReadBack() {
        FakePort port = new FakePort();
        assertEquals(Verdict.WRITTEN, TagWriter.write(port, records(), true, () -> Window.OPEN).verdict());
        assertEquals(List.of("open", "write", "lock", "readBack"), port.calls);
    }

    @Test public void aFailedLockIsUnsupportedAfterTheWrite() {
        FakePort port = new FakePort();
        port.failLock = new TagWriter.Unsupported();
        TagWriter.WriteResult result = TagWriter.write(port, records(), true, () -> Window.OPEN);
        assertEquals("UNSUPPORTED", result.code());
        assertEquals(List.of("open", "write", "lock"), port.calls);
    }

    @Test public void readOnlyTagIsRefusedBeforeTheWrite() {
        FakePort port = new FakePort();
        port.info = new TagWriter.Info(TagWriter.Kind.NDEF, false, 144);
        TagWriter.WriteResult result = TagWriter.write(port, records(), false, () -> Window.OPEN);
        assertEquals(Verdict.FAILED, result.verdict());
        assertEquals("TAG_READ_ONLY", result.code());
        assertEquals(List.of("open"), port.calls);
    }

    @Test public void messageOverCapacityIsTooSmall() {
        FakePort port = new FakePort();
        port.info = new TagWriter.Info(TagWriter.Kind.NDEF, true, NdefRecords.messageSize(records()) - 1);
        assertEquals("TAG_TOO_SMALL", TagWriter.write(port, records(), false, () -> Window.OPEN).code());
        port.info = new TagWriter.Info(TagWriter.Kind.NDEF, true, NdefRecords.messageSize(records()));
        assertEquals(Verdict.WRITTEN, TagWriter.write(port, records(), false, () -> Window.OPEN).verdict());
    }

    @Test public void aBlankFormatableTagHasNoKnownCapacity() {
        FakePort port = new FakePort();
        port.info = new TagWriter.Info(TagWriter.Kind.FORMATABLE, true, -1);
        assertEquals(Verdict.WRITTEN, TagWriter.write(port, records(), false, () -> Window.OPEN).verdict());
    }

    @Test public void aTagWithoutNdefIsUnsupported() {
        FakePort port = new FakePort();
        port.info = new TagWriter.Info(TagWriter.Kind.NONE, false, 0);
        assertEquals("UNSUPPORTED", TagWriter.write(port, records(), false, () -> Window.OPEN).code());
    }

    @Test public void tagLossDuringTheWriteIsTagLost() {
        FakePort port = new FakePort();
        port.failWrite = new IOException("lost");
        TagWriter.WriteResult result = TagWriter.write(port, records(), false, () -> Window.OPEN);
        assertEquals("TAG_LOST", result.code());
        assertEquals(List.of("open", "write"), port.calls);
    }

    @Test public void platformRefusalOfTheMessageIsUnsupported() {
        FakePort port = new FakePort();
        port.failWrite = new TagWriter.Unsupported();
        assertEquals("UNSUPPORTED", TagWriter.write(port, records(), false, () -> Window.OPEN).code());
    }

    @Test public void expiredHoldWritesNothing() {
        FakePort port = new FakePort();
        TagWriter.WriteResult result = TagWriter.write(port, records(), false, () -> Window.EXPIRED);
        assertEquals(Verdict.EXPIRED, result.verdict());
        assertEquals(List.of("open"), port.calls);
        assertEquals(Verdict.GONE, TagWriter.write(new FakePort(), records(), false, () -> Window.GONE).verdict());
    }

    @Test public void isoDepTagWithoutLinkIsRefused() {
        assertTrue(TagWriter.refusesBasicWrite(null, "isodep", null));
        assertTrue(TagWriter.refusesBasicWrite(null, "isodep", "type4"));
        assertTrue(TagWriter.refusesBasicWrite(null, "nfca", "type4"));
        assertTrue(!TagWriter.refusesBasicWrite(null, "ndef", "type3"));
        assertTrue(!TagWriter.refusesBasicWrite(f -> bytes("6D00"), "isodep", null));
        assertTrue(TagWriter.refusesBasicWrite(f -> bytes("0404023000110591AF"), "isodep", null));
    }

    @Test public void ntag4xxGetVersionIsSecureTier() throws Exception {
        assertTrue(TagWriter.isSecureVersion(bytes("04040230001105")));
        assertTrue(!TagWriter.isSecureVersion(bytes("6A82")));
        assertTrue(TagWriter.isSecureVersion(null));
        assertTrue(TagWriter.isSecureVersion(new byte[0]));
        assertTrue(TagWriter.isSecureVersion(bytes("04")));
        assertTrue(TagWriter.isSecureVersion(bytes("91CA")));
        assertTrue(!TagWriter.isSecureVersion(bytes("9000")));
        assertTrue(TagWriter.isSecureTier(f -> bytes("0404023000110591AF")));
        assertTrue(!TagWriter.isSecureTier(f -> bytes("6D00")));
        assertTrue(TagWriter.isSecureTier(f -> { throw new IOException("gone"); }));
        assertTrue(TagWriter.isSecureTier(f -> { throw new IllegalStateException("timeout"); }));
        assertTrue(TagWriter.isSecureTier(f -> bytes("0401013300350591AF")));
        assertTrue(!TagWriter.isSecureTier(f -> bytes("0201010000000591AF")));
    }
}
