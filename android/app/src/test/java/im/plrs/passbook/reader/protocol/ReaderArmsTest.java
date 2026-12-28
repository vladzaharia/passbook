package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import org.junit.Test;

public final class ReaderArmsTest {
    private static final long NOW = 1_000_000L;

    private static TagHold.Verdict verdict(TagLock lock, String purpose) {
        return new TagHold.Verdict(null, lock, NOW + 60_000, purpose, null);
    }

    private static void verified(ReaderArms arms, String reader, String hold) {
        assertTrue(arms.verified(reader, hold, verdict(TagLock.NONE, null), NOW, NOW));
    }

    @Test public void everyReaderReadsByDefault() {
        ReaderArms arms = new ReaderArms();
        assertEquals(Intent.READ, arms.intent("r-00000001", NOW));
        assertNull(arms.writer(NOW));
    }

    @Test public void writeNeedsAHoldAndAWindowInsideFiveMinutes() {
        ReaderArms arms = new ReaderArms();
        assertFalse(arms.arm("r-1", Intent.WRITE, null, NOW + 1000, NOW, NOW).ok());
        assertFalse(arms.arm("r-1", Intent.WRITE, "", NOW + 1000, NOW, NOW).ok());
        assertFalse("past", arms.arm("r-1", Intent.WRITE, "h", NOW, NOW, NOW).ok());
        assertFalse("too far", arms.arm("r-1", Intent.PROGRAM, "h", NOW + 5 * 60_000L + 1, NOW, NOW).ok());
        assertFalse(arms.arm("r-1", null, "h", NOW + 1000, NOW, NOW).ok());
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertTrue(arms.arm("r-1", Intent.WRITE, "h", NOW + 5 * 60_000L, NOW, NOW).ok());
        assertEquals("an unverified hold is read", Intent.READ, arms.intent("r-1", NOW));
        assertNotNull(arms.pending("r-1", NOW));
        verified(arms, "r-1", "h");
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
        assertNull(arms.pending("r-1", NOW));
    }

    @Test public void aVerdictForAnotherHoldOrARefusedOneChangesNothing() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW);
        assertFalse(arms.verified("r-1", "other", verdict(TagLock.NONE, null), NOW, NOW));
        assertFalse(arms.verified("r-1", "h", TagHold.Verdict.refused(TagHold.UNVERIFIED), NOW, NOW));
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        arms.drop("r-1");
        assertNull(arms.pending("r-1", NOW));
        assertFalse(arms.verified("r-1", "h", verdict(TagLock.NONE, null), NOW, NOW));
    }

    @Test public void thePageLockOnlyNarrowsTheVerifiedLock() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW, true);
        assertEquals("nothing before verification", TagLock.NONE, arms.lock("r-1", NOW));
        arms.verified("r-1", "h", verdict(TagLock.PASSWORD, null), NOW, NOW);
        assertEquals(TagLock.PASSWORD, arms.lock("r-1", NOW));
        ReaderArms noAsk = new ReaderArms();
        noAsk.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW, false);
        noAsk.verified("r-1", "h", verdict(TagLock.PERMANENT, null), NOW, NOW);
        assertEquals(TagLock.NONE, noAsk.lock("r-1", NOW));
    }

    @Test public void theVerdictCapsTheWindow() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h", NOW + 200_000, NOW, NOW);
        arms.verified("r-1", "h", new TagHold.Verdict(null, TagLock.NONE, NOW + 5_000, null, null), NOW, NOW);
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW + 4_999));
        assertEquals(Intent.READ, arms.intent("r-1", NOW + 5_000));
    }

    @Test public void windowRunsOnTheMonotonicClockNotTheWallClock() {
        ReaderArms arms = new ReaderArms();
        assertTrue(arms.arm("r-1", Intent.WRITE, "h", NOW + 2000, NOW, 50_000).ok());
        assertTrue(arms.verified("r-1", "h", verdict(TagLock.NONE, null), NOW, 50_000));
        // The device clock set back changes nothing: only the elapsed time counts.
        assertEquals(Intent.WRITE, arms.intent("r-1", 51_999));
        assertEquals(Intent.READ, arms.intent("r-1", 52_000));
    }

    @Test public void holdExpiryDropsBackToRead() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.PROGRAM, "h", NOW + 2000, NOW, NOW);
        verified(arms, "r-1", "h");
        assertEquals(Intent.PROGRAM, arms.intent("r-1", NOW + 1999));
        assertEquals(Intent.READ, arms.intent("r-1", NOW + 2000));
        assertNull(arms.writer(NOW + 2000));
        assertEquals(Intent.READ, arms.intent("r-1", NOW + 1));
    }

    @Test public void atMostOneReaderIsArmedForWriteOrProgram() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW, NOW);
        ReaderArms.Result second = arms.arm("r-2", Intent.PROGRAM, "h2", NOW + 60_000, NOW, NOW);
        assertTrue(second.ok());
        assertEquals("r-1", second.disarmed());
        verified(arms, "r-2", "h2");
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertEquals(Intent.PROGRAM, arms.intent("r-2", NOW));
        assertEquals("r-2", arms.writer(NOW));
    }

    @Test public void armingTheSameReaderAgainDisarmsNobodyElse() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW, NOW);
        ReaderArms.Result again = arms.arm("r-1", Intent.PROGRAM, "h2", NOW + 60_000, NOW, NOW);
        assertTrue(again.ok());
        assertNull(again.disarmed());
        verified(arms, "r-1", "h2");
        assertEquals(Intent.PROGRAM, arms.intent("r-1", NOW));
    }

    @Test public void armingReadOnAnotherReaderMovesTheActiveReaderAndDisarmsTheWriter() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW, NOW);
        assertEquals("r-1", arms.arm("r-2", Intent.READ, null, 0, NOW, NOW).disarmed());
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertEquals("r-2", arms.active());
    }

    @Test public void aFailedArmChangesNothing() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h1");
        assertFalse(arms.arm("r-2", Intent.WRITE, null, NOW + 60_000, NOW, NOW).ok());
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
    }

    @Test public void aCardOnAnotherReaderDoesNotStealTheWriteArm() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h1");
        arms.seen("r-2", NOW);
        assertEquals("r-1", arms.active());
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
        ReaderArms idle = new ReaderArms();
        idle.seen("r-3", NOW);
        assertEquals("r-3", idle.active());
    }

    @Test public void programDoesNotOutliveItsCardSessionButWriteDoes() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.PROGRAM, "h", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h");
        arms.released("r-1");
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertNull("the program arm is gone", arms.pending("r-1", NOW));
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h");
        arms.released("r-1");
        assertEquals("the next card needs its own check", Intent.READ, arms.intent("r-1", NOW));
        assertNotNull(arms.pending("r-1", NOW));
        verified(arms, "r-1", "h");
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
    }

    @Test public void resetAndForget() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h");
        arms.reset();
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertNull(arms.active());
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h");
        arms.forget("r-2");
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
        arms.forget("r-1");
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
    }

    @Test public void forgettingAnArmedReaderClosesTheWindow() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h");
        assertNotNull(arms.writer(NOW));
        arms.forget("r-1");
        assertNull(arms.writer(NOW));
        assertEquals(0, arms.windowLeft(NOW));
    }

    @Test public void changeListenerFiresOnArmDropAndExpiry() {
        ReaderArms arms = new ReaderArms();
        int[] fired = {0};
        arms.onChange(() -> fired[0]++);
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW, NOW);
        verified(arms, "r-1", "h");
        int afterArm = fired[0];
        assertTrue(afterArm > 0);
        assertEquals(60_000, arms.windowLeft(NOW));
        assertNull(arms.writer(NOW + 60_001));
        assertTrue("expiry notifies", fired[0] > afterArm);
        assertEquals(0, arms.windowLeft(NOW + 60_001));
    }
}
