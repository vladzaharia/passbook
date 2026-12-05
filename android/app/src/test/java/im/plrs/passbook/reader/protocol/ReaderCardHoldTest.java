package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ReaderCardTest.Rig;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** A11: a USB reader arm only takes effect once the shell verified the hold for the card's own UID. */
public final class ReaderCardHoldTest {
    private static final String PRE = "9071000002000000";
    private static final String WRITE = "FFD600040401020304";

    private static Rig rig(Intent intent, boolean wantLock, TagHold.Verdict verdict) {
        Rig rig = new Rig(true);
        rig.verdict = verdict;
        rig.slot.answers.put("FF00000001" + "60", "0004040201000F039000");
        rig.slot.answers.put("FFB0000304", "E110120F9000");
        assertTrue(rig.arms.arm(ReaderCardTest.READER, intent, "hold-1", rig.wall + 60_000, rig.wall, rig.mono, wantLock).ok());
        rig.card.poll(true);
        return rig;
    }

    private static TagHold.Verdict ok(TagLock lock, String purpose) {
        return new TagHold.Verdict(null, lock, 1_000_000 + 60_000, purpose, null);
    }

    @Test public void theUidComesFromTheReaderNotThePage() {
        Rig rig = rig(Intent.WRITE, false, ok(TagLock.NONE, null));
        assertEquals(List.of("hold-1:write:" + ReaderCardTest.UID), rig.fetched);
        assertEquals("FFCA000000", rig.slot.sent.get(0));
    }

    @Test public void aVerifiedHoldUnlocksTheWrite() {
        Rig rig = rig(Intent.WRITE, false, ok(TagLock.NONE, null));
        rig.send("a1", WRITE);
        assertFalse(rig.out.lastRefused);
        assertTrue(rig.slot.sent.contains(WRITE));
    }

    @Test public void anUnverifiedHoldDropsTheWholeArmIncludingItsLock() {
        Rig rig = rig(Intent.WRITE, true, TagHold.Verdict.refused(TagHold.UNVERIFIED));
        assertEquals(Intent.READ, rig.arms.intent(ReaderCardTest.READER, rig.mono));
        assertEquals(TagLock.NONE, rig.arms.lock(ReaderCardTest.READER, rig.mono));
        assertNull(rig.arms.pending(ReaderCardTest.READER, rig.mono));
        rig.send("a1", WRITE);
        assertTrue(rig.out.lastRefused);
        assertFalse(rig.slot.sent.contains(WRITE));
        assertEquals(1, rig.out.holdFailures.size());
        assertEquals(TagHold.UNVERIFIED, rig.out.holdFailures.get(0));
    }

    @Test public void aUidMismatchIsRefusedWithItsCode() {
        Rig rig = rig(Intent.PROGRAM, false, TagHold.Verdict.refused(TagHold.UID_MISMATCH));
        assertEquals(List.of(TagHold.UID_MISMATCH), rig.out.holdFailures);
        rig.send("a1", PRE);
        assertTrue(rig.out.lastRefused);
    }

    @Test public void aReaderThatGivesNoUidFailsClosed() {
        Rig rig = new Rig(true);
        rig.slot.answers.put("FFCA000000", "6300");
        rig.arms.arm(ReaderCardTest.READER, Intent.WRITE, "hold-1", rig.wall + 60_000, rig.wall, rig.mono, true);
        rig.card.poll(true);
        assertTrue(rig.fetched.isEmpty());
        assertEquals(List.of(TagHold.UNVERIFIED), rig.out.holdFailures);
        assertEquals(Intent.READ, rig.arms.intent(ReaderCardTest.READER, rig.mono));
    }

    @Test public void theVerifiedLockOnlyNarrowsToThePagesRequest() {
        Rig lockAsked = rig(Intent.WRITE, true, ok(TagLock.PASSWORD, null));
        assertEquals(TagLock.PASSWORD, lockAsked.arms.lock(ReaderCardTest.READER, lockAsked.mono));
        Rig noAsk = rig(Intent.WRITE, false, ok(TagLock.PERMANENT, null));
        assertEquals(TagLock.NONE, noAsk.arms.lock(ReaderCardTest.READER, noAsk.mono));
    }

    @Test public void aBlankHoldAllowsOnePreHold71() {
        Rig rig = rig(Intent.PROGRAM, false, ok(TagLock.NONE, "blank"));
        rig.send("a1", PRE);
        assertFalse(rig.out.lastRefused);
        rig.send("a2", PRE);
        assertTrue("one before the lift", rig.out.lastRefused);
    }

    @Test public void aRekeyHoldHasNoCount() {
        Rig rig = rig(Intent.PROGRAM, false, ok(TagLock.NONE, "rekey"));
        for (int i = 0; i < 3; i++) {
            rig.send("a" + i, PRE);
            assertFalse(rig.out.lastRefused);
        }
    }

    @Test public void anUpgradeNamesTheCardSessionOrIsRefused() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.arms.arm(ReaderCardTest.READER, Intent.WRITE, "hold-1", rig.wall + 60_000, rig.wall, rig.mono, false);
        rig.card.checkHold("not-this-card");
        assertEquals(List.of("SESSION_NOT_READ"), rig.out.holdFailures);
        assertEquals(Intent.READ, rig.arms.intent(ReaderCardTest.READER, rig.mono));
    }

    @Test public void theHoldWindowEndsTheVerifiedSteps() {
        Rig rig = rig(Intent.WRITE, false, new TagHold.Verdict(null, TagLock.NONE, 1_000_000 + 2_000, null, null));
        rig.mono += 2_000;
        rig.send("a1", WRITE);
        assertTrue(rig.out.lastRefused);
        assertFalse(rig.slot.sent.contains(WRITE));
    }

    @Test public void aCardSwappedDuringTheFetchIsNotVerified() {
        Rig rig = new Rig(true);
        rig.slot.answers.put("FF00000001" + "60", "0004040201000F039000");
        rig.slot.answers.put("FFB0000304", "E110120F9000");
        rig.card.holds(new ReaderCard.Holds() {
            @Override public TagHold.Verdict verify(String holdId, String intent, String uid) {
                rig.slot.answers.put("FFCA000000", "DEADBEEF9000");
                return rig.verdict;
            }
            @Override public long wall() { return rig.wall; }
        });
        assertTrue(rig.arms.arm(ReaderCardTest.READER, Intent.WRITE, "hold-1", rig.wall + 60_000, rig.wall, rig.mono, true).ok());
        rig.card.poll(true);
        assertEquals(List.of(TagHold.UNVERIFIED), rig.out.holdFailures);
        assertEquals(Intent.READ, rig.arms.intent(ReaderCardTest.READER, rig.mono));
        assertEquals(TagLock.NONE, rig.arms.lock(ReaderCardTest.READER, rig.mono));
    }

    @Test public void aSlotChangeWithACardPresentEndsTheOpenSession() {
        Rig rig = rig(Intent.WRITE, false, ok(TagLock.NONE, null));
        assertEquals(1, rig.out.count("card:"));
        rig.card.slotChange(true);
        assertEquals(1, rig.out.count("gone:"));
        assertEquals(2, rig.out.count("card:"));
        assertEquals("the new card is fetched for itself", 2, rig.fetched.size());
    }
}
