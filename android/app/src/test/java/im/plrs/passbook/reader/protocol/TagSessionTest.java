package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class TagSessionTest {
    private static final long NOW = 1_000_000L;
    private static final String SELECT_NDEF_AID = "00A4040007D276000085010100";

    private final List<String> events = new ArrayList<>();
    private final List<List<String>> responses = new ArrayList<>();
    private boolean refusedFlag;
    private long deadline = -2;
    private boolean readerOn;
    private final TagSession.Out out = new TagSession.Out() {
        @Override public void tag(String session, NdefReader.Tag tag) { events.add("tag:" + session); }
        @Override public void apdu(String id, String session, List<String> r, boolean refused) {
            events.add("apdu:" + id); responses.add(r); refusedFlag = refused;
        }
        @Override public void lost(String session) { events.add("lost:" + session); }
        @Override public void reader(boolean on) { readerOn = on; }
        @Override public void deadline(long atMs) { deadline = atMs; }
    };
    private final TagSession session = new TagSession(out);
    private final List<String> sent = new ArrayList<>();
    private byte[] reply = {(byte) 0x90, 0};
    private boolean fail;
    private final TagSession.Link link = apdu -> {
        if (fail) throw new IOException("gone");
        sent.add(ApduAllowList.hex(apdu));
        return reply;
    };
    private final NdefReader.Tag tag = new NdefReader.Tag("04aabbcc", false, "a", null);

    private void arm(String intent, long expires) {
        assertTrue(session.start("s1", intent, "hold", expires, false, 20_000, NOW));
        assertEquals(TagSession.State.WAITING, session.state());
        assertTrue(readerOn);
    }

    @Test public void readNeedsNoHoldOrWindow() {
        assertTrue(session.start("s1", "read", null, null, false, 20_000, NOW));
        assertEquals(NOW + 20_000, deadline);
        session.found(tag, link, "unknown", null, NOW + 1);
        assertEquals(TagSession.State.HELD, session.state());
        assertEquals(List.of("tag:s1"), events);
    }

    @Test public void relaysAllowedApdus() {
        arm("write", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        session.apdus("a1", "s1", List.of(SELECT_NDEF_AID), NOW + 2);
        assertEquals(List.of(SELECT_NDEF_AID), sent);
        assertEquals(List.of("9000"), responses.get(0));
        assertFalse(refusedFlag);
    }

    @Test public void refusesOutsideTheAllowListAndSendsNothing() {
        arm("program", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        session.apdus("a1", "s1", List.of("80CA9F7F00"), NOW + 2);
        assertTrue(sent.isEmpty());
        assertTrue(refusedFlag);
    }

    @Test public void stopsAtAnErrorStatus() {
        arm("write", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        reply = new byte[] {0x6A, (byte) 0x82};
        session.apdus("a1", "s1", List.of(SELECT_NDEF_AID, SELECT_NDEF_AID), NOW + 2);
        assertEquals(1, sent.size());
        assertEquals(List.of("6A82"), responses.get(0));
    }

    @Test public void ioFailureEndsTheSession() {
        arm("write", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        fail = true;
        session.apdus("a1", "s1", List.of(SELECT_NDEF_AID), NOW + 2);
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.contains("lost:s1"));
        assertFalse(readerOn);
    }

    @Test public void holdExpiryEndsTheSessionAndRefusesRelay() {
        arm("write", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        assertEquals(NOW + 60_000, deadline);
        session.apdus("a1", "s1", List.of(SELECT_NDEF_AID), NOW + 60_000);
        assertTrue(sent.isEmpty());
        assertTrue(refusedFlag);
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.contains("lost:s1"));
    }

    @Test public void waitingExpiresAtTheTimeout() {
        arm("program", NOW + 30_000);
        assertEquals(NOW + 20_000, deadline);
        session.expire(NOW + 19_999);
        assertEquals(TagSession.State.WAITING, session.state());
        session.expire(NOW + 20_000);
        assertEquals(TagSession.State.IDLE, session.state());
        assertEquals(List.of("lost:s1"), events);
        assertFalse(readerOn);
    }

    @Test public void cancelAndEndAreQuiet() {
        arm("write", NOW + 60_000);
        session.cancel();
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.isEmpty());
        assertFalse(readerOn);
        arm("write", NOW + 60_000);
        session.end("other");
        assertEquals(TagSession.State.WAITING, session.state());
        session.end("s1");
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.isEmpty());
    }

    @Test public void secondSessionIsRefused() {
        arm("read", NOW + 60_000);
        assertFalse(session.start("s2", "read", null, null, false, 20_000, NOW));
        assertEquals(List.of("lost:s2"), events);
        assertEquals(TagSession.State.WAITING, session.state());
    }

    @Test public void writeAndProgramNeedAHoldAndAWindow() {
        assertFalse(session.start("s1", "write", null, NOW + 60_000, false, 20_000, NOW));
        assertFalse(session.start("s2", "program", "hold", null, false, 20_000, NOW));
        assertFalse(session.start("s3", "program", "hold", NOW - 1, false, 20_000, NOW));
        assertFalse(session.start("s4", "write", "hold", NOW + ApduAllowList.PROGRAM_MAX_AHEAD_MS + 1, false, 20_000, NOW));
        assertFalse(session.start("s5", "bogus", "hold", NOW + 1000, false, 20_000, NOW));
        assertEquals(5, events.size());
        assertEquals(TagSession.State.IDLE, session.state());
    }

    @Test public void relayForAnotherSessionIsRefused() {
        arm("write", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        session.apdus("a1", "other", List.of(SELECT_NDEF_AID), NOW + 2);
        assertTrue(sent.isEmpty());
        assertTrue(refusedFlag);
    }

    @Test public void readSessionCannotWrite() {
        arm("read", NOW + 60_000);
        session.found(tag, link, "unknown", null, NOW + 1);
        session.apdus("a1", "s1", List.of("00D600000401020304"), NOW + 2);
        assertTrue(sent.isEmpty());
        assertTrue(refusedFlag);
    }
}
