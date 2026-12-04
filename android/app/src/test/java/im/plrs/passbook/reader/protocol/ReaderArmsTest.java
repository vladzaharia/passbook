package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import org.junit.Test;

public final class ReaderArmsTest {
    private static final long NOW = 1_000_000L;

    @Test public void everyReaderReadsByDefault() {
        ReaderArms arms = new ReaderArms();
        assertEquals(Intent.READ, arms.intent("r-00000001", NOW));
        assertNull(arms.writer(NOW));
    }

    @Test public void writeNeedsAHoldAndAWindowInsideFiveMinutes() {
        ReaderArms arms = new ReaderArms();
        assertFalse(arms.arm("r-1", Intent.WRITE, null, NOW + 1000, NOW).ok());
        assertFalse(arms.arm("r-1", Intent.WRITE, "", NOW + 1000, NOW).ok());
        assertFalse("past", arms.arm("r-1", Intent.WRITE, "h", NOW, NOW).ok());
        assertFalse("too far", arms.arm("r-1", Intent.PROGRAM, "h", NOW + 5 * 60_000L + 1, NOW).ok());
        assertFalse(arms.arm("r-1", null, "h", NOW + 1000, NOW).ok());
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertTrue(arms.arm("r-1", Intent.WRITE, "h", NOW + 5 * 60_000L, NOW).ok());
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
    }

    @Test public void holdExpiryDropsBackToRead() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.PROGRAM, "h", NOW + 2000, NOW);
        assertEquals(Intent.PROGRAM, arms.intent("r-1", NOW + 1999));
        assertEquals(Intent.READ, arms.intent("r-1", NOW + 2000));
        assertNull(arms.writer(NOW + 2000));
        assertEquals(Intent.READ, arms.intent("r-1", NOW + 1));
    }

    @Test public void atMostOneReaderIsArmedForWriteOrProgram() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW);
        ReaderArms.Result second = arms.arm("r-2", Intent.PROGRAM, "h2", NOW + 60_000, NOW);
        assertTrue(second.ok());
        assertEquals("r-1", second.disarmed());
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertEquals(Intent.PROGRAM, arms.intent("r-2", NOW));
        assertEquals("r-2", arms.writer(NOW));
    }

    @Test public void armingTheSameReaderAgainDisarmsNobodyElse() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW);
        ReaderArms.Result again = arms.arm("r-1", Intent.PROGRAM, "h2", NOW + 60_000, NOW);
        assertTrue(again.ok());
        assertNull(again.disarmed());
        assertEquals(Intent.PROGRAM, arms.intent("r-1", NOW));
    }

    @Test public void armingReadOnAnotherReaderMovesTheActiveReaderAndDisarmsTheWriter() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW);
        assertEquals("r-1", arms.arm("r-2", Intent.READ, null, 0, NOW).disarmed());
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertEquals("r-2", arms.active());
    }

    @Test public void aFailedArmChangesNothing() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW);
        assertFalse(arms.arm("r-2", Intent.WRITE, null, NOW + 60_000, NOW).ok());
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
    }

    @Test public void aCardOnAnotherReaderDoesNotStealTheWriteArm() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h1", NOW + 60_000, NOW);
        arms.seen("r-2", NOW);
        assertEquals("r-1", arms.active());
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
        ReaderArms idle = new ReaderArms();
        idle.seen("r-3", NOW);
        assertEquals("r-3", idle.active());
    }

    @Test public void programDoesNotOutliveItsCardSessionButWriteDoes() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.PROGRAM, "h", NOW + 60_000, NOW);
        arms.released("r-1");
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW);
        arms.released("r-1");
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
    }

    @Test public void resetAndForget() {
        ReaderArms arms = new ReaderArms();
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW);
        arms.reset();
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
        assertNull(arms.active());
        arms.arm("r-1", Intent.WRITE, "h", NOW + 60_000, NOW);
        arms.forget("r-2");
        assertEquals(Intent.WRITE, arms.intent("r-1", NOW));
        arms.forget("r-1");
        assertEquals(Intent.READ, arms.intent("r-1", NOW));
    }
}
