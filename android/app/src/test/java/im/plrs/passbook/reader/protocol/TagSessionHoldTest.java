package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** A11: only a hold the shell fetched and verified unlocks a lock, a PWD write or a program frame. */
public class TagSessionHoldTest {
    private static final long WALL = 1_000_000L;
    private static final String PWD_WRITE = "A22BAABBCCDD";
    private static final String WRITE = "00A4040007D276000085010100";
    private static final String PRE = "9071000002000000";

    private long now = 5_000;
    private long seq;
    private String uid;
    private String holdId;
    private final List<String> failed = new ArrayList<>();
    private final List<String> held = new ArrayList<>();
    private final List<Boolean> refusals = new ArrayList<>();
    private final List<String> expired = new ArrayList<>();
    private final List<String> sent = new ArrayList<>();
    private final TagSession session = new TagSession(new TagSession.Out() {
        @Override public void tag(String opId, String s, NdefReader.Tag tag) { }
        @Override public void apdu(String id, String s, List<String> r, boolean refused) { refusals.add(refused); }
        @Override public void lost(String s) { }
        @Override public void reader(boolean on) { }
        @Override public void deadline(long atMs) { }
        @Override public void verify(String opId, String s, String hold, String intent, String u, long n) { seq = n; uid = u; holdId = hold; }
        @Override public void hold(String opId, String s, String intent, String lock, long expiresAt) { held.add(intent + ":" + lock + ":" + expiresAt); }
        @Override public void holdFailed(String opId, String s, String code) { failed.add(code); }
        @Override public void apduExpired(String id, String s, List<String> r) { expired.add(id); refusals.add(true); }
    }, () -> now, () -> "m1");
    private final TagSession.Link link = apdu -> {
        if (ApduAllowList.hex(apdu).equals("9060000000")) return new byte[] {0x6D, 0};
        sent.add(ApduAllowList.hex(apdu));
        return new byte[] {(byte) 0x90, 0};
    };
    private final NdefReader.Tag tag = new NdefReader.Tag("04aabbcc", false, "a", null);

    private void open(String intent, boolean pageLock) {
        assertTrue(session.start("s1", intent, "hold", WALL + 60_000, pageLock, 20_000, WALL));
        assertTrue(session.found(tag, link, "ntag213", 18));
    }

    private static TagHold.Verdict verdict(TagLock lock, String purpose, long expiresAt) {
        return new TagHold.Verdict(null, lock, expiresAt, purpose, null);
    }

    /** Whether a Type 2 PWD write is allowed under the lock the session now allows. */
    private boolean pwd() {
        TagSession.Claim claim = session.claim("m1");
        return ApduAllowList.isType2FrameAllowed(PWD_WRITE, "ntag213", 18, claim == null ? TagLock.NONE : claim.lock());
    }

    private boolean ask(String apdu) {
        int before = refusals.size();
        session.apdus("a" + before, "m1", List.of(apdu));
        return !refusals.get(refusals.size() - 1);
    }

    @Test public void anInventedHoldCannotLockOrWritePwd() {
        open("write", true);
        assertEquals("the shell asks for the hold itself", "hold:write:04aabbcc", holdId + ":" + "write" + ":" + uid);
        assertFalse("no verdict yet", pwd());
        assertTrue(sent.isEmpty());
        assertNull(session.claim("m1"));
        session.holdResult("m1", seq, TagHold.Verdict.refused(TagHold.UNVERIFIED), WALL);
        assertEquals(List.of(TagHold.UNVERIFIED), failed);
        assertFalse(pwd());
        assertTrue(sent.isEmpty());
        assertNull(session.claim("m1"));
    }

    @Test public void aVerifiedLockAllowsPwdOnlyWhenThePageAsked() {
        open("write", true);
        session.holdResult("m1", seq, verdict(TagLock.PASSWORD, null, WALL + 60_000), WALL);
        assertEquals(List.of("write:password:" + (WALL + 60_000)), held);
        assertTrue(pwd());
        assertEquals(TagLock.PASSWORD, session.claim("m1").lock());
        session.cancel();
        sent.clear();
        open("write", false);
        session.holdResult("m1", seq, verdict(TagLock.PASSWORD, null, WALL + 60_000), WALL);
        assertFalse("the page did not ask for a lock", pwd());
        assertEquals(TagLock.NONE, session.claim("m1").lock());
    }

    @Test public void aRefusedWriteHoldKeepsRefusingStepsAndNeverClaims() {
        open("write", false);
        session.holdResult("m1", seq, TagHold.Verdict.refused(TagHold.UID_MISMATCH), WALL);
        assertEquals(List.of(TagHold.UID_MISMATCH), failed);
        assertEquals(TagSession.State.HELD, session.state());
        assertFalse(ask("00D6000004" + "01020304"));
        assertNull(session.claim("m1"));
    }

    @Test public void aStaleVerdictIsIgnored() {
        open("write", false);
        long first = seq;
        session.holdResult("m1", first + 5, verdict(TagLock.NONE, null, WALL + 60_000), WALL);
        session.holdResult("other", first, verdict(TagLock.NONE, null, WALL + 60_000), WALL);
        assertTrue(held.isEmpty());
        assertNull(session.claim("m1"));
    }

    @Test public void theVerdictCapsTheWindowAndALateStepIsExpired() {
        open("write", false);
        session.holdResult("m1", seq, verdict(TagLock.NONE, null, WALL + 3_000), WALL);
        now += 2_999;
        assertTrue(ask(WRITE));
        now += 1;
        assertFalse(ask(WRITE));
        assertEquals(1, expired.size());
    }

    @Test public void programFramesAreRefusedUntilTheHoldVerifies() {
        open("program", false);
        assertFalse(ask(PRE));
        assertTrue(sent.isEmpty());
        assertEquals("a refusal ends a program session", TagSession.State.IDLE, session.state());
        open("program", false);
        session.holdResult("m1", seq, verdict(TagLock.NONE, "rekey", WALL + 60_000), WALL);
        assertTrue(ask(PRE));
        assertTrue(ask("9071000002010000"));
    }

    @Test public void aBlankHoldRefusesOtherKeyNos() {
        open("program", false);
        session.holdResult("m1", seq, verdict(TagLock.NONE, "blank", WALL + 60_000), WALL);
        assertFalse(ask("9071000002010000"));
        assertTrue(sent.isEmpty());
    }

    @Test public void blankCountSurvivesAReFetch() {
        open("program", false);
        session.holdResult("m1", seq, verdict(TagLock.NONE, "blank", WALL + 60_000), WALL);
        assertTrue(ask(PRE));
        session.holdOp("op2", "m1", "hold", WALL + 60_000L, "program", WALL);
        session.holdResult("m1", seq, verdict(TagLock.NONE, "blank", WALL + 60_000), WALL);
        assertEquals(2, held.size());
        assertFalse("the count is per session", ask(PRE));
    }

    @Test public void aReFetchWithAChangedPurposeEndsTheSession() {
        open("program", false);
        session.holdResult("m1", seq, verdict(TagLock.NONE, "blank", WALL + 60_000), WALL);
        session.holdOp("op2", "m1", "hold", WALL + 60_000L, "program", WALL);
        session.holdResult("m1", seq, verdict(TagLock.NONE, "rekey", WALL + 60_000), WALL);
        assertEquals(List.of(TagHold.UNVERIFIED), failed);
        assertEquals(TagSession.State.IDLE, session.state());
    }

    @Test public void aReadSessionUpgradesWithTagSessionHold() {
        open("read", false);
        assertEquals(TagSession.State.HELD, session.state());
        session.holdOp("op2", "m1", "hold-7", WALL + 60_000L, "write", WALL);
        assertEquals("hold-7", holdId);
        assertEquals("04aabbcc", uid);
        assertFalse("not yet verified", pwd());
        session.holdResult("m1", seq, verdict(TagLock.NONE, null, WALL + 60_000), WALL);
        assertEquals(1, held.size());
        assertTrue(ask(WRITE));
        assertNotNull(session.claim("m1"));
    }

    @Test public void anUpgradeNeedsALiveReadSession() {
        session.holdOp("op1", "m1", "hold", WALL + 60_000L, "write", WALL);
        assertEquals(List.of("SESSION_NOT_READ"), failed);
        failed.clear();
        open("write", false);
        session.holdOp("op2", "m1", "hold", WALL + 60_000L, "write", WALL);
        assertEquals("a write session cannot be upgraded", List.of("SESSION_NOT_READ"), failed);
        session.cancel();
        failed.clear();
        open("read", false);
        session.holdOp("op3", "other", "hold", WALL + 60_000L, "write", WALL);
        assertEquals(List.of("SESSION_NOT_READ"), failed);
        assertTrue("the read session survives", session.state() == TagSession.State.HELD);
    }

    @Test public void anUpgradeWindowIsCappedAndAPastOneRefused() {
        open("read", false);
        session.holdOp("op2", "m1", "hold", WALL - 1, "write", WALL);
        assertEquals(List.of(TagHold.EXPIRED), failed);
        assertEquals(TagSession.State.IDLE, session.state());
        failed.clear();
        open("read", false);
        session.holdOp("op3", "m1", "hold", WALL + 6 * 60_000L, "write", WALL);
        assertEquals("a window beyond five minutes is refused", 1, failed.size());
    }
}
