package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class TagSessionTest {
    private static final long WALL = 1_000_000L;
    private static final String SELECT_NDEF_AID = "00A4040007D276000085010100";
    private static final String LOCK_PAGE_28 = "FFD600280400000000";

    private long now = 5_000;
    private final List<String> events = new ArrayList<>();
    private final List<List<String>> responses = new ArrayList<>();
    private final List<Boolean> refusals = new ArrayList<>();
    private String minted;
    private long deadline = -2;
    private boolean readerOn;
    private final TagSession.Out out = new TagSession.Out() {
        @Override public void tag(String opId, String sessionId, NdefReader.Tag tag) { events.add("tag:" + opId + ":" + sessionId); minted = sessionId; }
        @Override public void apdu(String id, String session, List<String> r, boolean refused) {
            events.add("apdu:" + id); responses.add(new ArrayList<>(r)); refusals.add(refused);
        }
        @Override public void lost(String session) { events.add("lost:" + session); }
        @Override public void reader(boolean on) { readerOn = on; }
        @Override public void deadline(long atMs) { deadline = atMs; }
        @Override public void verify(String opId, String session, String holdId, String intent, String uid, long seq) {
            asked.add(holdId + ":" + intent + ":" + uid); lastSeq = seq;
        }
    };
    private final List<String> asked = new ArrayList<>();
    private long lastSeq;
    private final TagSession session = new TagSession(out, () -> now, () -> "minted-1");
    private final List<String> sent = new ArrayList<>();
    private byte[] reply = {(byte) 0x90, 0};
    private boolean fail;
    private Runnable during = () -> { };
    private final TagSession.Link link = apdu -> {
        if (ApduAllowList.hex(apdu).equals("9060000000")) return new byte[] {0x6D, 0};
        during.run();
        if (fail) throw new IOException("gone");
        sent.add(ApduAllowList.hex(apdu));
        return reply;
    };
    private final NdefReader.Tag tag = new NdefReader.Tag("04aabbcc", false, "a", null);

    private void arm(String intent, long expiresInMs) {
        assertTrue(session.start("s1", intent, "hold", WALL + expiresInMs, false, 20_000, WALL));
        assertEquals(TagSession.State.WAITING, session.state());
        assertTrue(readerOn);
    }

    /** A held tag whose hold the shell has not fetched yet. */
    private void unverified(String intent, long expiresInMs) {
        arm(intent, expiresInMs);
        assertTrue(session.found(tag, link, "ntag213", 18));
        assertEquals("minted-1", minted);
    }

    private static TagHold.Verdict verdict(TagLock lock, String purpose, long expiresAt) {
        return new TagHold.Verdict(null, lock, expiresAt, purpose, null);
    }

    /** A held tag whose hold verified, with no lock. */
    private void hold(String intent, long expiresInMs) {
        unverified(intent, expiresInMs);
        if (!intent.equals("read")) session.holdResult("minted-1", lastSeq, verdict(TagLock.NONE, null, WALL + expiresInMs), WALL);
    }

    @Test public void holdOver100CharactersIsRefused() {
        assertFalse(session.start("s1", "write", "h".repeat(101), WALL + 60_000, false, 20_000, WALL));
        assertTrue(session.start("s2", "write", "h".repeat(100), WALL + 60_000, false, 20_000, WALL));
    }

    @Test public void readNeedsNoHoldOrWindow() {
        assertTrue(session.start("s1", "read", null, null, false, 20_000, WALL));
        assertEquals(now + 20_000, deadline);
        assertTrue(session.found(tag, link, "unknown", null));
        assertEquals(TagSession.State.HELD, session.state());
        assertEquals(List.of("tag:s1:minted-1"), events);
    }

    @Test public void heldSessionIsKnownByTheMintedId() {
        hold("write", 60_000);
        session.apdus("a1", "s1", List.of(SELECT_NDEF_AID));
        assertTrue(sent.isEmpty());
        assertTrue(refusals.get(0));
        session.apdus("a2", "minted-1", List.of(SELECT_NDEF_AID));
        assertEquals(List.of(SELECT_NDEF_AID), sent);
        assertFalse(refusals.get(1));
        session.cancel();
        arm("write", 60_000);
        session.expire(); // not yet
        now += 20_000;
        session.expire();
        assertEquals("lost:s1", events.get(events.size() - 1)); // waiting: the op id
    }

    @Test public void lostAfterHoldCarriesTheMintedId() {
        hold("write", 60_000);
        now += 60_000;
        session.expire();
        assertEquals("lost:minted-1", events.get(events.size() - 1));
    }

    @Test public void relaysAllowedApdus() {
        hold("write", 60_000);
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID));
        assertEquals(List.of(SELECT_NDEF_AID), sent);
        assertEquals(List.of("9000"), responses.get(0));
        assertFalse(refusals.get(0));
    }

    @Test public void refusesOutsideTheAllowListAndSendsNothing() {
        hold("program", 60_000);
        session.apdus("a1", "minted-1", List.of("80CA9F7F00"));
        assertTrue(sent.isEmpty());
        assertTrue(refusals.get(0));
    }

    @Test public void pageLockFlagIsIgnored() {
        // The page asks for lock; the shell honours it only after a server hold, which does not exist yet.
        assertTrue(session.start("s1", "write", "hold", WALL + 60_000, true, 20_000, WALL));
        assertTrue(session.found(tag, link, "ntag213", 18));
        session.apdus("a1", "minted-1", List.of("00D60028040000000" + "0"));
        assertTrue(sent.isEmpty());
        assertTrue(refusals.get(0));
    }

    @Test public void stopsAtAnErrorStatus() {
        hold("write", 60_000);
        reply = new byte[] {0x6A, (byte) 0x82};
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID, SELECT_NDEF_AID));
        assertEquals(1, sent.size());
        assertEquals(List.of("6A82"), responses.get(0));
    }

    @Test public void ioFailureSendsTheResponsesSoFarThenLost() {
        hold("write", 60_000);
        during = () -> { if (!sent.isEmpty()) fail = true; };
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID, SELECT_NDEF_AID));
        assertEquals(TagSession.State.IDLE, session.state());
        assertEquals(List.of("9000"), responses.get(0));
        assertTrue("tag loss answers refused, as iOS does", refusals.get(0));
        assertEquals("lost:minted-1", events.get(events.size() - 1));
        assertEquals("apdu:a1", events.get(events.size() - 2));
        assertFalse(readerOn);
    }

    @Test public void clsFFFramesNeverReachTheCard() {
        for (String frame : List.of("FFCA000000", "FFB0000410", "FFD600040401020304")) {
            hold("read", 60_000);
            session.apdus("a1", "minted-1", List.of(frame));
            assertTrue(sent.isEmpty());
            assertTrue(refusals.get(refusals.size() - 1));
            assertEquals("a refusal ends a read session", TagSession.State.IDLE, session.state());
        }
    }

    @Test public void cancelAndNotifyEndsAnOpenSessionAndTellsThePage() {
        arm("read", 0);
        session.cancelAndNotify();
        assertEquals(TagSession.State.IDLE, session.state());
        assertEquals(List.of("lost:s1"), events);
        session.cancelAndNotify();
        assertEquals(1, events.size());
    }

    @Test public void zeroKeyFirstKeyingEndsTheSessionBeforePartTwoReachesTheCard() throws Exception {
        hold("program", 60_000);
        java.util.Map<String, String> cases = java.util.Map.of(
            "7ACA0FD9BCD6EC7C9F97466616E6A282", "21D814C9D8E9C2C027FDB81697E96C3A6A51D7A83EA7F852975A533E9DDDB0A2");
        String challenge = cases.keySet().iterator().next();
        reply = bytes(challenge + "91AF");
        session.apdus("a1", "minted-1", List.of("9071000002000000"));
        assertEquals(1, sent.size());
        assertFalse(refusals.get(0));
        session.apdus("a2", "minted-1", List.of("90AF000020" + cases.get(challenge) + "00"));
        assertEquals(1, sent.size());
        assertTrue(refusals.get(1));
        assertEquals(TagSession.State.IDLE, session.state());
        assertEquals("lost:minted-1", events.get(events.size() - 1));
    }

    private static byte[] bytes(String hex) {
        int[] v = ApduAllowList.toBytes(hex);
        byte[] out = new byte[v.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) v[i];
        return out;
    }

    @Test public void holdExpiryEndsTheSessionAndRefusesRelay() {
        hold("write", 60_000);
        assertEquals(5_000 + 60_000, deadline);
        now += 60_000;
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID));
        assertTrue(sent.isEmpty());
        assertTrue(refusals.get(0));
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.contains("lost:minted-1"));
    }

    @Test public void expiryIsCheckedBeforeEachApdu() {
        hold("write", 60_000);
        during = () -> now += 40_000; // each exchange takes 40 s
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID, SELECT_NDEF_AID, SELECT_NDEF_AID));
        assertEquals(2, sent.size());
        assertEquals(List.of("9000", "9000"), responses.get(0));
        assertTrue(refusals.get(0));
        assertEquals("lost:minted-1", events.get(events.size() - 1));
    }

    @Test public void cancelDuringAnExchangeStopsTheRelayWithOneReply() {
        hold("write", 60_000);
        during = session::cancel;
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID, SELECT_NDEF_AID));
        assertEquals(1, sent.size());
        assertEquals(1, responses.size());
        assertTrue(refusals.get(0));
        assertFalse(events.stream().anyMatch(e -> e.startsWith("lost")));
    }

    @Test public void aRelayThatOutlivesItsSessionSendsNoResponses() {
        hold("write", 60_000);
        during = () -> { if (!sent.isEmpty()) session.cancel(); };
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID, SELECT_NDEF_AID));
        assertEquals(2, sent.size());
        assertEquals(List.of(List.of()), responses);
        assertTrue(refusals.get(0));
    }

    @Test public void aTagOpenedForAnEndedSessionIsRefusedByTheNext() {
        arm("read", 0);
        long openedIn = session.generation();
        session.cancel();
        arm("read", 0);
        assertFalse(session.found(tag, link, "unknown", null, openedIn));
        assertEquals(TagSession.State.WAITING, session.state());
        assertTrue(session.found(tag, link, "unknown", null, session.generation()));
    }

    @Test public void earlyTimerSetsTheTimerAgain() {
        arm("program", 30_000);
        assertEquals(5_000 + 20_000, deadline);
        deadline = -2;
        now += 19_999;
        session.expire();
        assertEquals(TagSession.State.WAITING, session.state());
        assertEquals(5_000 + 20_000, deadline);
        now += 1;
        session.expire();
        assertEquals(TagSession.State.IDLE, session.state());
        assertEquals(List.of("lost:s1"), events);
        assertFalse(readerOn);
    }

    @Test public void deadlineFollowsTheMonotonicClockNotTheWallClock() {
        // expiresAt is epoch time, but only its distance from now is used: a wall clock that later jumps does not move it.
        arm("write", 60_000);
        assertEquals(5_000 + 20_000, deadline);
        assertTrue(session.found(tag, link, "unknown", null));
        assertEquals(5_000 + 60_000, deadline);
    }

    @Test public void cancelAndEndAreQuiet() {
        arm("write", 60_000);
        session.cancel();
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.isEmpty());
        assertFalse(readerOn);
        arm("write", 60_000);
        session.end("other");
        assertEquals(TagSession.State.WAITING, session.state());
        session.end("s1");
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.isEmpty());
    }

    @Test public void secondSessionIsRefused() {
        arm("read", 60_000);
        assertFalse(session.start("s2", "read", null, null, false, 20_000, WALL));
        assertEquals(List.of("lost:s2"), events);
        assertEquals(TagSession.State.WAITING, session.state());
    }

    @Test public void reusingTheLiveSessionIdIsRefusedWithoutTouchingIt() {
        hold("write", 60_000);
        events.clear();
        assertFalse(session.start("s1", "read", null, null, false, 20_000, WALL));
        assertFalse(session.start("minted-1", "read", null, null, false, 20_000, WALL));
        assertTrue(events.isEmpty());
        assertEquals(TagSession.State.HELD, session.state());
        session.apdus("a1", "minted-1", List.of(SELECT_NDEF_AID));
        assertEquals(1, sent.size());
    }

    @Test public void aSecondTagDoesNotReplaceTheHeldOne() {
        hold("write", 60_000);
        assertFalse(session.found(tag, link, "unknown", null));
        assertEquals(TagSession.State.HELD, session.state());
        assertEquals(1, events.stream().filter(e -> e.startsWith("tag:")).count());
    }

    @Test public void writeAndProgramNeedAHoldAndAWindow() {
        assertFalse(session.start("s1", "write", null, WALL + 60_000, false, 20_000, WALL));
        assertFalse(session.start("s2", "program", "hold", null, false, 20_000, WALL));
        assertFalse(session.start("s3", "program", "hold", WALL - 1, false, 20_000, WALL));
        assertFalse(session.start("s4", "write", "hold", WALL + ApduAllowList.PROGRAM_MAX_AHEAD_MS + 1, false, 20_000, WALL));
        assertFalse(session.start("s5", "bogus", "hold", WALL + 1000, false, 20_000, WALL));
        assertEquals(5, events.size());
        assertEquals(TagSession.State.IDLE, session.state());
    }

    @Test public void relayForAnotherSessionIsRefused() {
        hold("write", 60_000);
        session.apdus("a1", "other", List.of(SELECT_NDEF_AID));
        assertTrue(sent.isEmpty());
        assertTrue(refusals.get(0));
        assertNotEquals("other", minted);
    }

    @Test public void readSessionCannotWrite() {
        assertTrue(session.start("s1", "read", null, null, false, 20_000, WALL));
        assertTrue(session.found(tag, link, "ntag213", 18));
        session.apdus("a1", "minted-1", List.of("00D6000004" + "01020304"));
        assertTrue(sent.isEmpty());
        assertTrue(refusals.get(0));
    }

    @Test public void claimNeedsTheHeldWriteSessionAndItsMintedId() {
        arm("write", 60_000);
        assertNull(session.claim("s1")); // waiting
        session.found(tag, link, "ntag213", 18);
        assertNull(session.claim("minted-1")); // the hold is not verified yet
        session.holdResult("minted-1", lastSeq, verdict(TagLock.NONE, null, WALL + 60_000), WALL);
        assertNull(session.claim("s1")); // the op id is not the minted one
        TagSession.Claim claim = session.claim("minted-1");
        assertEquals("ntag213", claim.chip());
        assertEquals(Integer.valueOf(18), claim.ccSize());
        assertEquals(TagSession.Window.OPEN, session.window(claim.generation()));
    }

    @Test public void aReadOrProgramSessionHasNoWriteClaim() {
        hold("read", 0);
        assertNull(session.claim("minted-1"));
        session.cancel();
        hold("program", 60_000);
        assertNull(session.claim("minted-1"));
    }

    @Test public void windowExpiresAtTheHoldAndGoneAfterEnd() {
        hold("write", 60_000);
        long generation = session.claim("minted-1").generation();
        now += 60_000;
        assertEquals(TagSession.Window.EXPIRED, session.window(generation));
        session.expire();
        assertEquals(TagSession.State.IDLE, session.state());
        assertTrue(events.contains("lost:minted-1"));
        assertEquals(TagSession.Window.GONE, session.window(generation));
    }

    @Test public void tagLostEndsTheSessionAndTellsThePageOnce() {
        hold("write", 60_000);
        long generation = session.claim("minted-1").generation();
        session.tagLost(generation);
        assertEquals(TagSession.State.IDLE, session.state());
        assertEquals("lost:minted-1", events.get(events.size() - 1));
        int count = events.size();
        session.tagLost(generation);
        assertEquals(count, events.size());
    }

    @Test public void aStaleClaimCannotEndANewSession() {
        hold("write", 60_000);
        long old = session.claim("minted-1").generation();
        session.cancel();
        hold("write", 60_000);
        session.tagLost(old);
        assertEquals(TagSession.State.HELD, session.state());
    }
}
